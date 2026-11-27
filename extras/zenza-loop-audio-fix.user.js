// ==UserScript==
// @name         ZenzaWatch ループ再生 音声復帰
// @namespace    https://www.nicovideo.jp/
// @version      1.3.0
// @description  ZenzaWatchでループ（リピート）再生を長時間続けると、巻き戻しのタイミングで音声だけ戻らなくなることがある問題への外付け対策。巻き戻し直後の音声詰まりを検知したら、ごく小さなシークで音声フラグメントの再取得を促します。
// @author       yama
// @match        https://www.nicovideo.jp/watch/*
// @updateURL    https://raw.githubusercontent.com/TobuHituzi/zenzawatch-release-mirror/main/extras/zenza-loop-audio-fix.user.js
// @downloadURL  https://raw.githubusercontent.com/TobuHituzi/zenzawatch-release-mirror/main/extras/zenza-loop-audio-fix.user.js
// @run-at       document-end
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    /*
     * =====================================================
     * ZenzaWatch ループ再生 音声復帰 (zenza-loop-audio-fix)
     * =====================================================
     *
     * 背景（実測済み）:
     *   ニコ動のHLS配信では映像フラグメント(.cmfv)と
     *   音声フラグメント(.cmfa)が別々に届く。ループ再生で
     *   先頭に巻き戻るたび、映像はキャッシュで賄われるのに
     *   音声だけは毎回ネットワーク再取得が必要になる。
     *   ところが長時間ループを続けると、その再取得が
     *   巻き戻し経路で時々走らず、映像は進むのに音声だけ
     *   出なくなることがある（実機で確認済み）。
     *   その状態で手動シークすると音声が戻ることも確認済みで、
     *   シークが「音声だけ再取得」経路を踏み直すためと
     *   考えられる。
     *
     * このスクリプトの動き:
     *   ・ZenzaWatchの <video> (blob: = MSE再生) を監視する
     *   ・ループの巻き戻し（wrap）を検知する。ZenzaWatchが
     *     video要素を作り直す場合があるため、状態は要素に
     *     紐付けずグローバルに持ち、要素の差し替えを跨いでも
     *     wrapを検知できるようにしている
     *   ・巻き戻し直後の短い観察窓の中で
     *     「再生中なのに再生位置が進まない／バッファが
     *     再生位置をカバーしていない」状態が続いたら、
     *     音声詰まりとみなして現在位置+0.1秒への
     *     マイクロシーク（nudge）を実行し、再取得を促す
     *   ・介入は1回の巻き戻しにつき最大2回まで、
     *     クールダウン付き。ユーザーが自分でシークした
     *     直後や、一時停止中・シークバー操作中は介入しない
     *   ・ループOFF、MSEでない再生（プログレッシブ等）、
     *     短い動画では何もしない
     *   ・すべての介入はコンソールに
     *     [zenza-loop-audio-fix] 接頭辞付きで記録する
     *
     * ZenzaWatch本体には一切手を入れない外付けスクリプト。
     * 状態は window.__zenzaLoopAudioFix でも参照できる
     * （動作確認用）。
     */

    const LOG_PREFIX = '[zenza-loop-audio-fix]';

    // ---- 調整パラメータ ----
    const POLL_MS = 500;              // 状態ポーリング間隔
    const WRAP_WINDOW_MS = 20000;     // 巻き戻し後の観察窓
    const STALL_SUSTAIN_MS = 2000;    // 詰まりがこの時間続いたら介入
    const MAX_NUDGES_PER_WRAP = 2;    // 1回の巻き戻しあたりの介入上限
    const NUDGE_COOLDOWN_MS = 5000;   // 介入の最小間隔
    const USER_SEEK_SUPPRESS_MS = 10000; // ユーザー操作後の介入抑制
    const MIN_DURATION_SEC = 30;      // これより短い動画は対象外
    const NUDGE_OFFSETS = [0.1, 0.5]; // 1回目/2回目のシーク量(秒)

    function log(...args) {
        console.log(LOG_PREFIX, ...args);
    }

    // ---- 音声フラグメント(.cmfa)取得の観測 ----
    const audioRes = { count: 0, lastAt: 0 };
    try {
        if (performance.setResourceTimingBufferSize) {
            performance.setResourceTimingBufferSize(1000);
        }
        new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
                if (e.name && e.name.includes('.cmfa')) {
                    audioRes.count++;
                    audioRes.lastAt = Date.now();
                }
            }
        }).observe({ type: 'resource', buffered: true });
    } catch (e) { /* Resource Timing が使えない環境では件数条件を省略 */ }

    // ---- 公開状態（動作確認用） ----
    const stats = {
        version: '1.3.0',
        debug: {}, // 直近tickの判定スナップショット（診断用）
        bound: false,
        wraps: 0,
        nudges: 0,
        lastWrapAt: 0,
        lastNudgeAt: 0,
        events: [], // {at, kind, detail}
    };
    window.__zenzaLoopAudioFix = stats;
    function record(kind, detail) {
        stats.events.push({ at: Date.now(), kind, detail });
        if (stats.events.length > 50) stats.events.shift();
    }

    // ---- グローバル状態（video要素の差し替えを跨いで保持） ----
    const G = {
        el: null,              // 現在バインド中のvideo要素
        prevT: 0,              // 前回サンプルの再生位置
        prevDur: 0,            // 前回サンプルの動画長
        wrapAt: 0,             // 最後にwrapを検知した時刻
        cmfaAtWrap: 0,         // wrap時点の.cmfa件数
        nudgesThisWrap: 0,
        lastNudgeAt: 0,
        stallSince: 0,         // 詰まり条件が成立し始めた時刻
        lastAdvanceWall: 0,    // 再生位置が最後に進んだ時刻
        lastAdvanceT: 0,
        ownSeekUntil: 0,       // 自分のnudgeによるシーク中（この時刻まで）
        lastUserActionAt: 0,   // ユーザーのシーク/操作の時刻
        waitingSinceWrap: false, // wrap後に waiting/stalled が出たか
    };

    const listened = new WeakSet();
    function attachListeners(v) {
        if (listened.has(v)) return;
        listened.add(v);
        v.addEventListener('pointerdown', () => { G.lastUserActionAt = Date.now(); });
        v.addEventListener('seeking', () => {
            // ユーザーのシークとみなすのは「1.5秒を超えるジャンプ」だけ。
            // プレイヤー内部の詰まり回復シーク（微小な前進）まで
            // ユーザー操作として扱うと、抑制が更新され続けて
            // 永遠に介入できなくなるため。
            if (Date.now() <= G.ownSeekUntil) return;
            const delta = Math.abs((v.currentTime || 0) - G.prevT);
            if (delta > 1.5) G.lastUserActionAt = Date.now();
        });
        const onWait = () => {
            if (G.wrapAt && Date.now() - G.wrapAt < WRAP_WINDOW_MS) {
                G.waitingSinceWrap = true;
            }
        };
        v.addEventListener('waiting', onWait);
        v.addEventListener('stalled', onWait);
    }

    function findMainVideo() {
        // blob:(MSE) の video のうち、最も長いものを本編とみなす
        let best = null;
        document.querySelectorAll('video').forEach((v) => {
            const src = v.currentSrc || v.src || '';
            if (!src.startsWith('blob:')) return;
            if (!best || (v.duration || 0) > (best.duration || 0)) best = v;
        });
        return best;
    }

    function registerWrap(now, fromT, toT, fromDur) {
        G.wrapAt = now;
        G.cmfaAtWrap = audioRes.count;
        G.nudgesThisWrap = 0;
        G.stallSince = 0;
        G.waitingSinceWrap = false;
        G.lastAdvanceT = toT;
        G.lastAdvanceWall = now;
        stats.wraps++;
        stats.lastWrapAt = now;
        log(`wrap検知 #${stats.wraps}`, {
            from: +fromT.toFixed(2), to: +toT.toFixed(2), dur: +fromDur.toFixed(2),
            cmfaTotal: audioRes.count,
        });
        record('wrap', { n: stats.wraps, cmfa: audioRes.count });
    }

    function bufferedAhead(v) {
        // 再生位置を含むバッファレンジの残り秒数。
        // どのレンジにも含まれなければ null（ギャップ上）。
        try {
            const t = v.currentTime;
            for (let i = 0; i < v.buffered.length; i++) {
                if (t >= v.buffered.start(i) - 0.05 && t <= v.buffered.end(i)) {
                    return v.buffered.end(i) - t;
                }
            }
        } catch (e) { /* ignore */ }
        return null;
    }

    function tick() {
        const now = Date.now();
        const v = findMainVideo();
        if (!v) return;
        if (v !== G.el) {
            G.el = v;
            attachListeners(v);
            if (!stats.bound) {
                stats.bound = true;
                log('video要素にバインドしました', { duration: v.duration || null });
                record('bind', { duration: v.duration || null });
            }
        }
        const t = v.currentTime || 0;
        const dur = v.duration || 0;

        // --- 再生位置の前進を追跡 ---
        if (t > G.lastAdvanceT + 0.05) {
            G.lastAdvanceT = t;
            G.lastAdvanceWall = now;
        }

        // --- wrap（巻き戻し）検知 ---
        // 終端近く → 先頭近くへのジャンプ。要素が作り直された
        // 場合は「前回は終端近く・今回は先頭」でも検知する。
        // ユーザーシークでも形だけは似るが、その場合は
        // 直後の介入抑制が効く。wrap直後に先頭データ待ちで
        // 一時停止する環境でも取りこぼさないよう、paused中でも
        // 登録だけは行う（介入の可否は後段で判定する）。
        const isMSE = ((v.currentSrc || v.src || '').startsWith('blob:'));
        const eligible = isMSE && v.loop && (dur >= MIN_DURATION_SEC || G.prevDur >= MIN_DURATION_SEC);
        if (eligible && !v.ended && G.prevDur > 0) {
            const nearEnd = G.prevT > G.prevDur - 3;
            const jumpedToHead = t < G.prevT - G.prevDur * 0.5 && t < 5;
            if (nearEnd && jumpedToHead && now - G.wrapAt > 3000) {
                registerWrap(now, G.prevT, t, G.prevDur);
            }
        }
        G.prevT = t;
        if (dur > 0) G.prevDur = dur;

        const dbg = stats.debug;
        dbg.at = now; dbg.t = +t.toFixed(2); dbg.dur = +dur.toFixed(2);
        dbg.loop = !!v.loop; dbg.isMSE = isMSE; dbg.eligible = eligible;
        dbg.paused = v.paused; dbg.seeking = v.seeking; dbg.rs = v.readyState;
        dbg.wrapAge = G.wrapAt ? now - G.wrapAt : null;
        if (!eligible) { G.stallSince = 0; dbg.exit = 'not-eligible'; return; }
        if (!G.wrapAt || now - G.wrapAt > WRAP_WINDOW_MS) { G.stallSince = 0; dbg.exit = 'outside-window'; return; }

        // --- 音声詰まりの兆候を評価 ---
        // seeking中でも評価する。巻き戻し直後のシークは「先頭の
        // データが届かない」ことで完了せず、seeking=true のまま
        // 固着するのが詰まりの一形態だからである（実測で確認）。
        // 通常のシークはすぐ完了し、ユーザーのシークは直後の
        // 抑制で除外されるため、誤介入にはつながらない。
        if (v.paused || v.ended) { G.stallSince = 0; dbg.exit = 'paused-or-ended'; return; }
        dbg.seekingStuck = v.seeking;

        const ahead = bufferedAhead(v);
        const frozenMs = now - G.lastAdvanceWall; // 再生位置が止まってからの時間
        dbg.ahead = ahead === null ? null : +ahead.toFixed(2);
        dbg.frozenMs = frozenMs;
        const inGap = ahead === null;               // バッファのギャップ上にいる
        const starved = ahead !== null && ahead <= 0.25; // バッファ残量ほぼゼロ
        const cmfaDelta = audioRes.count - G.cmfaAtWrap;

        let reason = null;
        if ((inGap || starved) && frozenMs >= 300) {
            reason = inGap ? 'buffer-gap' : 'buffer-starved';
        } else if (frozenMs >= STALL_SUSTAIN_MS && v.readyState <= 2 &&
                   (G.waitingSinceWrap || cmfaDelta === 0)) {
            reason = 'playhead-frozen';
        }

        dbg.reason = reason; dbg.cmfaDelta = cmfaDelta;
        dbg.waitingSinceWrap = G.waitingSinceWrap;
        if (!reason) { G.stallSince = 0; dbg.exit = 'no-reason'; return; }
        if (!G.stallSince) { G.stallSince = now; dbg.exit = 'stall-start'; return; }
        dbg.stallAge = now - G.stallSince;
        if (now - G.stallSince < STALL_SUSTAIN_MS) { dbg.exit = 'sustaining'; return; } // 継続を確認してから

        // --- ガードレール ---
        dbg.suppressLeft = Math.max(0, USER_SEEK_SUPPRESS_MS - (now - G.lastUserActionAt));
        dbg.hidden = document.hidden;
        if (G.nudgesThisWrap >= MAX_NUDGES_PER_WRAP) { dbg.exit = 'max-nudges'; return; }
        if (now - G.lastNudgeAt < NUDGE_COOLDOWN_MS) { dbg.exit = 'cooldown'; return; }
        if (now - G.lastUserActionAt < USER_SEEK_SUPPRESS_MS) { dbg.exit = 'user-suppress'; return; }
        if (document.hidden) { dbg.exit = 'hidden'; return; }
        dbg.exit = 'nudged';

        // --- nudge（マイクロシーク） ---
        const offset = NUDGE_OFFSETS[Math.min(G.nudgesThisWrap, NUDGE_OFFSETS.length - 1)];
        let target = t + offset;
        const durNow = dur || G.prevDur;
        if (target > durNow - 0.5) target = Math.max(0, durNow - 0.5);
        if (Math.abs(target - t) < 0.01) target = t + 0.25;

        G.ownSeekUntil = now + 1500;
        G.lastNudgeAt = now;
        G.nudgesThisWrap++;
        stats.nudges++;
        stats.lastNudgeAt = now;
        log(`nudge実行 #${stats.nudges} (wrap #${stats.wraps}, このwrapで${G.nudgesThisWrap}回目)`, {
            reason,
            from: +t.toFixed(2), to: +target.toFixed(2),
            ahead: ahead === null ? null : +ahead.toFixed(2),
            readyState: v.readyState,
            cmfaSinceWrap: cmfaDelta,
            waitingSinceWrap: G.waitingSinceWrap,
        });
        record('nudge', { reason, from: +t.toFixed(2), to: +target.toFixed(2), cmfaSinceWrap: cmfaDelta });
        try { v.currentTime = target; } catch (e) { log('nudge失敗', e); }
        G.stallSince = 0;
        // nudge後に再生位置が動き出すよう lastAdvance をリセット
        G.lastAdvanceT = target;
        G.lastAdvanceWall = now;
    }

    setInterval(tick, POLL_MS);
    log('有効化しました（ZenzaWatchのループ再生を監視します）');
})();
