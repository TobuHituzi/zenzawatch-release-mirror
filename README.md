# zenzawatch-release-mirror

[ButaMonky/ZenzaWatch](https://github.com/ButaMonky/ZenzaWatch) の **GitHub Releases だけ** を追従するミラーです。

上流のスクリプトは `@updateURL` / `@downloadURL` が `develop` ブランチを直接指しているため、そのままではブランチ追従の更新になります。このリポジトリでは、日次の GitHub Actions が上流の最新リリースを確認し、リリースアセットを取得して `@updateURL` / `@downloadURL` をこのリポジトリの固定URLに書き換えたうえで、同じタグでリリースし直します（`@version` は変更しません）。

## 使い方

以下のURLからインストールすると、以降の更新チェックはこのミラーの最新リリースだけを見るようになります。

- ZenzaWatch: https://github.com/TobuHituzi/zenzawatch-release-mirror/releases/latest/download/ZenzaWatch-dev.user.js
- MylistPocket: https://github.com/TobuHituzi/zenzawatch-release-mirror/releases/latest/download/MylistPocket.user.js
- ZenzaBlogPartsButton: https://github.com/TobuHituzi/zenzawatch-release-mirror/releases/latest/download/ZenzaBlogPartsButton.user.js

## 仕組み

- `.github/workflows/mirror.yml` が毎日 03:17 UTC（12:17 JST）に実行され、上流の `releases/latest` と比較して、新しいリリースがあるときだけ発行します。
- 書き換えは `scripts/rewrite_urls.py` が行い、発行前に「書き換え先URLがあること／上流の develop URLが残っていないこと」を検証します。
- 上流ライセンスは MIT-0 のため、改変・再配布に制限はありません。

## おまけ：ループ再生の音声復帰スクリプト（extras/）

`extras/zenza-loop-audio-fix.user.js` は、ZenzaWatch でループ（リピート）再生を長時間続けていると、巻き戻しのタイミングで**音声だけ戻ってこなくなる**ことがある問題への対策として作った、外付けのユーザースクリプトです。

- **上流ミラーとは別物です。** ミラーのリリースアセットは従来どおり上流と同一（URL書き換えのみ）で、このスクリプトはリリースには含まれません。ZenzaWatch 本体も改変しません。
- 仕組み：映像フラグメントはキャッシュで賄われますが、音声フラグメントは巻き戻しのたびに新規取得が必要です。その再供給が一度止まると映像だけが進みます（手動でシークすると音声が戻るのは、シークが音声の再取得を強制するためです）。このスクリプトは巻き戻し直後の音声再供給が本当に止まった場合だけ、巻き戻し直後の位置への再シークで同じ回復経路を自動で叩きます（v1.4.0〜。v1.3.0 の前進シーク方式は、正常な再取得中に誤介入して先頭が無音になる副作用があったため廃止しました。v1.4.1〜は ZenzaWatch 本体の動画要素が Shadow DOM 内にある環境でも正しく見張れます）。
- インストール：https://raw.githubusercontent.com/TobuHituzi/zenzawatch-release-mirror/main/extras/zenza-loop-audio-fix.user.js を Violentmonkey などで開いてインストールしてください（更新もこのURLを追従します）。ZenzaWatch と併せて有効にします。
- 誤介入防止：巻き戻し直後6秒間は評価せず、介入は「再生位置が5秒以上停止＋音声フラグメントの新規取得ゼロ」が3秒続いた場合に限ります。介入は1回の巻き戻しにつき最大2回、間隔8秒以上、手動シーク直後10秒間は介入しません。ループOFF・一時停止中・30秒未満の動画では何もしません。介入時はコンソールに `[zenza-loop-audio-fix]` のログが残ります。
- 制限：対策できるのは「巻き戻し直後に音声の再供給が止まる」型の詰まりだけです。セッション失効（403）など別の原因には効きません。
