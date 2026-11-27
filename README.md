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
