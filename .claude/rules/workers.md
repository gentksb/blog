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
---

# Cloudflare Workers

- Workerの構成は `cloudflare.config.ts`（`cf`、`@astrojs/cloudflare` 15以降、`@cloudflare/vitest-plugin` の `config: true` が読む）。`entrypoint` の `src/worker.ts` はAstroのビルド時生成モジュール（`virtual:astro-cloudflare:config`）に依存するため、テストから `exports.default.fetch()` などでWorkerを呼ぶとモジュールを解決できず失敗する。`@cloudflare/vitest-plugin` は `entrypoint` をWorkerが呼ばれた時点で読み込むので、Workerを呼ばないテストは影響を受けない。`@cloudflare/vitest-plugin` / `@astrojs/cloudflare` の更新時に、この制約が解消されていないか確認する
- Astroのセッション機能は使わないため `astro.config.ts` で `session: false` を指定している（astro 7.2.0 / `@astrojs/cloudflare` 14.2.0以降で有効）。これによりアダプタはSESSION KVバインディングをWorker構成へ注入せず、デプロイ時のKV自動プロビジョニングも起きず、セッションランタイムがWorkerバンドルから外れる
- `cloudflare.config.ts` の `placement.region: "aws:ap-northeast-1"` で、Workerのfetchハンドラを東京近傍のデータセンターで実行している。Workerはリクエストを受けたcoloで動き、subrequestもそのcoloから出る。そのため米国・欧州のcoloでOGPを取得すると、Yahoo! JAPANの短縮URL（4〜5ホップのリダイレクト）が1ホップ0.5〜2.4秒かかってタイムアウトしたり、500や403（EEA・英国での提供停止）が返ったりしていた。placementはfetchハンドラ全てに適用されるので、国外からの `/post/*` とServer Islandsも東京経由で処理される。`placement.mode: "smart"` は採らない。複数拠点からの安定したトラフィックがないと配置判定されず、1% のリクエストは転送されないため
- `/post/*` の静的ファイルは `src/worker.ts` が `env.ASSETS.fetch(request)` で先に取得する。アダプタに任せるとURL文字列だけでASSETSを呼ぶため、`_redirects` の `/post/` 規則が301を返さず（外部宛ては404）、再訪時の304も返らない。Workerはテストから呼べないので、変更時は `pnpm build` と `pnpm astro preview` で301と304を確認する

# AIエージェント向け Markdown 配信

`src/worker.ts` が `cf.verifiedBotCategory` / UA / `Accept: text/markdown` でAIエージェントを判定し、`/post/<slug>/` をSSRエンドポイント `/post/<slug>.md`（`src/pages/post/[...slug].md.ts`）へ内部リライトする。`cloudflare.config.ts` の `assets.runWorkerFirst: ["/post/*"]` が前提。

MDX → Markdownの変換ロジックは `src/lib/postToMarkdown.ts`。レンダリング経路とは別実装なので、記事の拡張記法を増やしたらここも追随させる。
