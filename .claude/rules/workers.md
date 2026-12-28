---
paths:
  - "cloudflare.config.ts"
  - "src/worker.ts"
  - "astro.config.ts"
  - "vitest.config.*"
  - "test/**"
  - "src/server/**"
  - "src/pages/post/**"
  - "src/lib/postToMarkdown.ts"
  - "src/integrations/**"
  - "src/pages/og-images.json.ts"
---

# Cloudflare Workers

- Workerの構成は `cloudflare.config.ts`（`cf`、`@astrojs/cloudflare` 15以降、`@cloudflare/vitest-plugin` の `config: true` が読む）。`entrypoint` の `src/worker.ts` はAstroのビルド時生成モジュール（`virtual:astro-cloudflare:config`）に依存するため、テストから `exports.default.fetch()` などでWorkerを呼ぶとモジュールを解決できず失敗する。`@cloudflare/vitest-plugin` は `entrypoint` をWorkerが呼ばれた時点で読み込むので、Workerを呼ばないテストは影響を受けない。`@cloudflare/vitest-plugin` / `@astrojs/cloudflare` の更新時に、この制約が解消されていないか確認する
- Astroのセッション機能は使わないため `astro.config.ts` で `session: false` を指定している（astro 7.2.0 / `@astrojs/cloudflare` 14.2.0以降で有効）。これによりアダプタはSESSION KVバインディングをWorker構成へ注入せず、デプロイ時のKV自動プロビジョニングも起きず、セッションランタイムがWorkerバンドルから外れる
- `cloudflare.config.ts` の `placement.region: "aws:ap-northeast-1"` で、Workerのfetchハンドラを東京近傍のデータセンターで実行している。Workerはリクエストを受けたcoloで動き、subrequestもそのcoloから出る。そのため米国・欧州のcoloでOGPを取得すると、Yahoo! JAPANの短縮URL（4〜5ホップのリダイレクト）が1ホップ0.5〜2.4秒かかってタイムアウトしたり、500や403（EEA・英国での提供停止）が返ったりしていた。placementはfetchハンドラ全てに適用されるので、国外からの `/post/*` とServer Islandsも東京経由で処理される。`placement.mode: "smart"` は採らない。複数拠点からの安定したトラフィックがないと配置判定されず、1% のリクエストは転送されないため
- `/post/*` の静的ファイルは `src/worker.ts` が `env.ASSETS.fetch(request)` で先に取得する。アダプタに任せるとURL文字列だけでASSETSを呼ぶため、`_redirects` の `/post/` 規則が301を返さず（外部宛ては404）、再訪時の304も返らない。Workerはテストから呼べないので、変更時は `pnpm build` と `pnpm astro preview` で301と304を確認する

# トレース

`cloudflare.config.ts` の `observability.traces` により、fetch・KV・Cache APIのスパンはランタイムが自動で作る。自動スパンから読み取れない判定（キャッシュの種別、再試行回数、HTTP 200で返るAPIエラー、フォールバック）だけを `src/server/services/tracing.ts` の `withSpan` で独自スパンに残す。

- 無料プランの取り込み上限（1日0.5GB、ログとトレースの合算）を消費するため、fetchやKVを1回ずつ包むだけのスパンは追加しない
- 自動スパンはfetch先のURL全体とKVのキーを記録する。外部のOpenTelemetry送信先を設定すると、URL自体が秘密であるSlack Webhookも送信されるため、設定前に除外方法を決める

# OG画像

`/post/<slug>/twitter-og.png` はビルド時に `src/integrations/ogImages` が全記事分を書き出す静的ファイルで、Workerでは生成しない。無料プランのCPU上限（1回10ms）に対し、Workerでの生成は1枚約400msかかるため。

- 記事の一覧は `src/pages/og-images.json.ts` が出力し、インテグレーションが読んだあと削除する
- `pnpm dev` では生成されず404になる。確認は `pnpm build` のあと `pnpm astro preview` で行う
- フォントは `@fontsource/noto-sans-jp` から読む。題名にフォントにない文字があると `test/unit/ogImageFonts.test.ts` が失敗する

# AIエージェント向け Markdown 配信

`src/worker.ts` が `cf.verifiedBotCategory` / UA / `Accept: text/markdown` でAIエージェントを判定し、`/post/<slug>/` をSSRエンドポイント `/post/<slug>.md`（`src/pages/post/[...slug].md.ts`）へ内部リライトする。`cloudflare.config.ts` の `assets.runWorkerFirst: ["/post/*"]` が前提。

MDX → Markdownの変換ロジックは `src/lib/postToMarkdown.ts`。レンダリング経路とは別実装なので、記事の拡張記法を増やしたらここも追随させる。
