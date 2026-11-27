// ==UserScript==
// @name         ZenzaWatch ループ再生 音声復帰
// @namespace    https://www.nicovideo.jp/
// @version      1.4.2
// @description  ZenzaWatchでループ（リピート）再生を長時間続けると、巻き戻しのタイミングで音声だけ戻らなくなることがある問題への外付け対策。巻き戻し後の音声再供給が本当に止まった場合だけ、巻き戻し位置への再シークで音声フラグメントの再取得を促します。
// @author       yama
// @match        *://www.nicovideo.jp/*
// @match        *://ext.nicovideo.jp/
// @match        *://ext.nicovideo.jp/#*
// @match        *://blog.nicovideo.jp/*
// @match        *://ch.nicovideo.jp/*
// @match        *://com.nicovideo.jp/*
// @match        *://commons.nicovideo.jp/*
// @match        *://dic.nicovideo.jp/*
// @match        *://ex.nicovideo.jp/*
// @match        *://info.nicovideo.jp/*
// @match        *://search.nicovideo.jp/*
// @match        *://uad.nicovideo.jp/*
// @match        *://snapshot.search.nicovideo.jp/*
// @match        *://*.nicovideo.jp/smile*
// @match        *://site.nicovideo.jp/*
// @match        *://anime.nicovideo.jp/*
// @match        https://www.upload.nicovideo.jp/niconico-garage/video/*
// @match        https://www.google.co.jp/search*
// @match        https://www.google.com/search*
// @match        https://*.bing.com/search*
// @match        https://feedly.com/*
// @match        https://ext.nicovideo.jp/api/getthumbinfo/*
// @exclude      *://ads.nicovideo.jp/*
// @exclude      *://www.nicovideo.jp/watch/*?edit=*
// @exclude      *://www.nicovideo.jp/watch/*?*zenza_official=1*
// @exclude      *://ch.nicovideo.jp/tool/*
// @exclude      *://flapi.nicovideo.jp/*
// @exclude      *://dic.nicovideo.jp/p/*
// @exclude      *://ext.nicovideo.jp/thumb/*
// @exclude      *://ext.nicovideo.jp/thumb_channel/*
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
     * v1.4.0 の方針（v1.3.0 の反省から全面改訂）:
     *   v1.3.0 は「バッファの隙間にいて再生位置が少し止まる」
     *   だけで介入していたため、巻き戻し直後の正常な音声
     *   再取得の最中にも誤ってシークしてしまい、先頭の
     *   数秒が無音になる・音がずれる副作用が実機で出た。
     *   v1.4.0 では以下に限定する:
     *   ・巻き戻し直後のグレース期間（6秒）は一切評価しない
     *     （正常な再取得が終わるのを待つ）
     *   ・介入条件は全部そろったときだけ:
     *       - 再生位置が5秒以上まったく進んでいない
     *       - 巻き戻し以降、音声フラグメントの新規取得が
     *         1件も起きていない（＝再供給が本当に止まっている）
     *       - バッファが再生位置をカバーしていないか、
     *         readyState が低い
     *     この状態がさらに3秒続いたら初めて介入する
     *   ・回復の手は「前に飛ばすシーク」をやめ、
     *     巻き戻し直後の位置へ戻す再シーク（1回目）と、
     *     一時停止→同じ位置へ再シーク→再生（2回目）にする。
     *     再生位置を前へ進めないので、内容の欠落や
     *     映像とのずれを起こしにくい。
     *   ・介入は1回の巻き戻しにつき最大2回まで、
     *     クールダウン付き。ユーザーが自分でシークした
     *     直後や、一時停止中は介入しない。
     *   ・ループOFF、MSEでない再生、短い動画では何もしない。
     *   ・すべての介入はコンソールに
     *     [zenza-loop-audio-fix] 接頭辞付きで記録する。
     *
     * v1.4.2 の変更（判定ロジックは v1.4.0 のまま）:
     *   ZenzaWatch は watch ページ以外（検索結果・マイリスト・
     *   チャンネル等）でもその場で動画を再生できるため、
     *   @match を watch だけに絞ると、ZenzaWatch が再生して
     *   いるのにこのスクリプトが存在しないページができてしまう。
     *   対象範囲を ZenzaWatch 本体の @match/@exclude に合わせた。
     *   このスクリプトの相手はあくまで ZenzaWatch 本体の
     *   プレイヤーであり、公式プレイヤーは対象ではない。
     *
     * v1.4.1 の変更（判定ロジックは v1.4.0 のまま）:
     *   ZenzaWatch の動画要素は Shadow DOM の中にあるため、
     *   通常の document.querySelectorAll('video') では届かず、
     *   環境によっては公式プレイヤー側の video 要素を掴んで
     *   肝心の ZenzaWatch 本体を見張れないことが分かった
     *   （2026-11-27 サーバー側テストで実測）。
     *   findMainVideo を Shadow DOM の内側まで探索する形にし、
     *   同じ長さの候補が複数あるときは再生中のものを優先する。
     *
     * ZenzaWatch本体には一切手を入れない外付けスクリプト。
     * 状態は window.__zenzaLoopAudioFix でも参照できる
     * （動作確認用）。
     */

    const LOG_PREFIX = '[zenza-loop-audio-fix]';

    // ---- 調整パラメータ ----
    const POLL_MS = 500;               // 状態ポーリング間隔
    const GRACE_MS = 6000;             // 巻き戻し直後は評価しない期間
    const WRAP_WINDOW_MS = 30000;      // 巻き戻し後の観察窓
    const FREEZE_MS = 5000;            // 再生位置がこの時間進まなければ「凍結」
    const STALL_SUSTAIN_MS = 3000;     // 詰まり条件がこの時間続いたら介入
    const MAX_NUDGES_PER_WRAP = 2;     // 1回の巻き戻しあたりの介入上限
    const NUDGE_COOLDOWN_MS = 8000;    // 介入の最小間隔
    const USER_SEEK_SUPPRESS_MS = 10000; // ユーザー操作後の介入抑制
    const MIN_DURATION_SEC = 30;       // これより短い動画は対象外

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
    } catch (e) { /* Resource Timing が使えない環境では .cmfa 条件を必須にできないため、その場合は介入しない */ }
    const hasCmfaSignal = () => audioRes.count > 0 || audioRes.lastAt > 0;

    // ---- 公開状態（動作確認用） ----
    const stats = {
        version: '1.4.2',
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
        wrapToT: 0,            // wrap直後の再生位置（≒先頭）
        cmfaAtWrap: 0,         // wrap時点の.cmfa件数
        nudgesThisWrap: 0,
        lastNudgeAt: 0,
        stallSince: 0,         // 詰まり条件が成立し始めた時刻
        lastAdvanceWall: 0,    // 再生位置が最後に進んだ時刻
        lastAdvanceT: 0,
        ownSeekUntil: 0,       // 自分のnudgeによるシーク中（この時刻まで）
        lastUserActionAt: 0,   // ユーザーのシーク/操作の時刻
        graceLogged: false,    // このwrapで正常回復ログを出したか
    };

    const listened = new WeakSet();
    function attachListeners(v) {
        if (listened.has(v)) return;
        listened.add(v);
        v.addEventListener('pointerdown', () => { G.lastUserActionAt = Date.now(); });
        v.addEventListener('seeking', () => {
            // ユーザーのシークとみなすのは「1.5秒を超えるジャンプ」だけ。
            if (Date.now() <= G.ownSeekUntil) return;
            const delta = Math.abs((v.currentTime || 0) - G.prevT);
            if (delta > 1.5) G.lastUserActionAt = Date.now();
        });
    }

    function collectVideos(root, out) {
        // Shadow DOM の内側まで再帰的に video 要素を集める
        root.querySelectorAll('video').forEach((v) => out.push(v));
        root.querySelectorAll('*').forEach((el) => {
            if (el.shadowRoot) collectVideos(el.shadowRoot, out);
        });
        return out;
    }

    function findMainVideo() {
        // blob:(MSE) の video のうち本編とみなせるものを選ぶ。
        // ZenzaWatch 本体の video は Shadow DOM 内にあり、表側には
        // 公式プレイヤーの video が残ることがあるため、内側まで探す。
        // 優先順位: 再生中のものを最優先し、次に最も長いもの。
        let best = null;
        let bestScore = -1;
        for (const v of collectVideos(document, [])) {
            const src = v.currentSrc || v.src || '';
            if (!src.startsWith('blob:')) continue;
            const score = (v.paused ? 0 : 1e9) + (v.duration || 0);
            if (score > bestScore) { best = v; bestScore = score; }
        }
        return best;
    }

    function registerWrap(now, fromT, toT, fromDur) {
        G.wrapAt = now;
        G.wrapToT = toT;
        G.cmfaAtWrap = audioRes.count;
        G.nudgesThisWrap = 0;
        G.stallSince = 0;
        G.graceLogged = false;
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

    function doNudge(v, now, t, reason, cmfaDelta) {
        const kind = G.nudgesThisWrap === 0 ? 'reseek-head' : 'pause-reseek-play';
        const target = G.wrapToT;
        G.ownSeekUntil = now + 2000;
        G.lastNudgeAt = now;
        G.nudgesThisWrap++;
        stats.nudges++;
        stats.lastNudgeAt = now;
        log(`nudge実行 #${stats.nudges} (wrap #${stats.wraps}, このwrapで${G.nudgesThisWrap}回目)`, {
            kind, reason,
            from: +t.toFixed(2), to: +target.toFixed(2),
            readyState: v.readyState,
            cmfaSinceWrap: cmfaDelta,
        });
        record('nudge', { kind, reason, from: +t.toFixed(2), to: +target.toFixed(2), cmfaSinceWrap: cmfaDelta });
        try {
            if (kind === 'reseek-head') {
                v.currentTime = target;
            } else {
                v.pause();
                setTimeout(() => {
                    try {
                        v.currentTime = target;
                        const p = v.play();
                        if (p && p.catch) p.catch(() => { /* 自動再生ブロック時は次の操作に任せる */ });
                    } catch (e) { log('nudge失敗(2回目)', e); }
                }, 400);
            }
        } catch (e) { log('nudge失敗', e); }
        G.stallSince = 0;
        G.lastAdvanceT = target;
        G.lastAdvanceWall = now;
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
        dbg.inShadow = (typeof ShadowRoot !== 'undefined') && (v.getRootNode() instanceof ShadowRoot);
        dbg.wrapAge = G.wrapAt ? now - G.wrapAt : null;
        if (!eligible) { G.stallSince = 0; dbg.exit = 'not-eligible'; return; }
        if (!G.wrapAt || now - G.wrapAt > WRAP_WINDOW_MS) { G.stallSince = 0; dbg.exit = 'outside-window'; return; }

        const wrapAge = now - G.wrapAt;
        const cmfaDelta = audioRes.count - G.cmfaAtWrap;
        dbg.cmfaDelta = cmfaDelta;

        // --- グレース期間：正常な再取得を見守るだけ ---
        if (wrapAge < GRACE_MS) {
            G.stallSince = 0;
            dbg.exit = 'grace';
            // 先頭が再生され始め、音声取得も走っていれば正常回復として記録
            if (!G.graceLogged && t > G.wrapToT + 1 && cmfaDelta > 0) {
                G.graceLogged = true;
                log(`wrap #${stats.wraps} は自力で回復しました（介入なし）`, { cmfaSinceWrap: cmfaDelta });
                record('grace-recovered', { cmfaSinceWrap: cmfaDelta });
            }
            return;
        }

        if (v.paused || v.ended) { G.stallSince = 0; dbg.exit = 'paused-or-ended'; return; }

        // --- 音声詰まりの兆候を評価（厳格版：全部そろったときだけ） ---
        const ahead = bufferedAhead(v);
        const frozenMs = now - G.lastAdvanceWall;
        dbg.ahead = ahead === null ? null : +ahead.toFixed(2);
        dbg.frozenMs = frozenMs;
        const inGap = ahead === null;
        const starved = ahead !== null && ahead <= 0.25;
        // .cmfa の観測自体ができない環境では「再供給停止」を断定できないため介入しない
        const noAudioSupply = hasCmfaSignal() && cmfaDelta === 0;

        const stalled =
            frozenMs >= FREEZE_MS &&
            noAudioSupply &&
            (inGap || starved || v.readyState <= 2);

        dbg.stalled = stalled;
        dbg.noAudioSupply = noAudioSupply;
        if (!stalled) { G.stallSince = 0; dbg.exit = 'not-stalled'; return; }
        if (!G.stallSince) { G.stallSince = now; dbg.exit = 'stall-start'; return; }
        dbg.stallAge = now - G.stallSince;
        if (now - G.stallSince < STALL_SUSTAIN_MS) { dbg.exit = 'sustaining'; return; }

        // --- ガードレール ---
        dbg.suppressLeft = Math.max(0, USER_SEEK_SUPPRESS_MS - (now - G.lastUserActionAt));
        dbg.hidden = document.hidden;
        if (G.nudgesThisWrap >= MAX_NUDGES_PER_WRAP) { dbg.exit = 'max-nudges'; return; }
        if (now - G.lastNudgeAt < NUDGE_COOLDOWN_MS) { dbg.exit = 'cooldown'; return; }
        if (now - G.lastUserActionAt < USER_SEEK_SUPPRESS_MS) { dbg.exit = 'user-suppress'; return; }
        if (document.hidden) { dbg.exit = 'hidden'; return; }
        dbg.exit = 'nudged';

        doNudge(v, now, t, 'audio-resupply-stopped', cmfaDelta);
    }

    setInterval(tick, POLL_MS);
    log('有効化しました（ZenzaWatchのループ再生を監視します）');
})();
