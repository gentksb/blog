# 幻想サイクル（Genso Cycle）ブログ

Astro + Cloudflare Workers（Static Assets + KV）で動く自転車ブログ。記事は `src/content/post/<年>/<月>/*.mdx`。
フレームワーク・依存のバージョンは `package.json`、Workers側の構成は `wrangler.jsonc` が正。

Reactは `src/components/jsx/share.tsx` と `StickyToc.tsx` の2つだけ。他はAstroコンポーネントで実装する。

## コマンド

- `pnpm dev` — workerd（Miniflare）上で起動。KVバインディングもローカルシミュレーションされる
- `pnpm dev:cf` — `pnpm build` 後に `dist/server/wrangler.json` でserve。本番ビルドの確認用
- `pnpm test:light` — シークレット不要。`*.credentialed.test.ts` だけを除外して残り全部を走らせる。Claude Code Webサンドボックスでは常にこちらを使う
- `pnpm test` — `*.credentialed.test.ts` を含み実Amazon APIを叩く。`PARTNER_TAG` / `CREATORS_CREDENTIAL_*` が必要でCI（lint-test.yml）専用。実APIや認証情報を要するテストを追加する場合はファイル名へ `.credentialed.test.ts` を付ける
- `pnpm typecheck` — `astro check`（`@astrojs/check`）。`.astro` / `.ts` / `.tsx` を横断して型検査する
- `pnpm lint` — oxfmtのcheckとoxlint。oxlintは `.oxlintrc.json` で `typeAware` を有効にしており、`oxlint-tsgolint` が型情報付きのルールを実行する
- `pnpm lint:unused` — knip。`git push` 前に必須

フォーマッタはoxfmt（設定は `.oxfmtrc.json`）。Edit / WriteのPostToolUseフック（`.claude/settings.json`）が `pnpm lint:fix` で自動実行するので手動実行は不要。`.astro` の整形には `@astrojs/compiler-rs` が必要で、`.astro` と `.mdx` はoxfmtに同梱されたPrettierが処理する。Tailwindのクラス順は `sortTailwindcss` が `.astro` の `class` / `class:list` を含めて並べ替える。oxlintはフックの対象外のため、`.ts` / `.tsx` / `.astro` を変更したら `git push` 前に `pnpm lint` を実行する。oxlintが `.astro` で検査するのはfrontmatterと `<script>` だけで、テンプレート式は対象外。型情報付きのルールは `.astro` に適用されない。textlintはnpm scriptを持たずVS Code拡張から実行される。記事MDX（`src/content/post`）は `.oxfmtrc.json` の `ignorePatterns` 対象で整形されない。`pnpm typecheck` はターン終了時のStopフック（`.claude/settings.json`）で自動実行されるため、こちらも手動実行は基本不要。

## 実装の注意点

### 記事 MDX の拡張記法

記事側にimportは書かない。記法は2通り。

- JSX記法（`<LinkCard>` `<Amzn>` `<SimpleLinkCard>`）: `src/plugins/mdx-auto-import.ts` が全MDXへimport文を注入する。対象一覧は `astro.config.ts` の `mdxAutoImport([...])` が正。増やすときは `knip.json` の `entry` も更新する
- コンテナディレクティブ記法（`:::positive` / `:::negative`）: 定義は `src/lib/directives.ts` の `DIRECTIVES` が単一の正で、コンポーネント名とMarkdown配信時の引用プレフィックスを持つ。satteriの `features.directive` が解析し、`src/plugins/satteri-directive-components.ts` が `DIRECTIVES` を引いてJSXノードへ変換、`src/pages/post/[...slug].astro` と `src/pages/page/[slug].astro` の `<Content components={{...}}>` がコンポーネントを解決する

satteriの `features.directive` はテキストディレクティブ（`:name`）とリーフディレクティブ（`::name`）も解析し、これらだけを無効化するオプションがない（satteri 0.11.7時点）。そのままでは本文の `1:30` や `12:00` の `:30` 以降が消えるため、`satteri-directive-components.ts` が両者を原文の文字列へ戻している。記事で使えるディレクティブはコンテナ記法だけ。satteri更新時に、コンテナ記法だけを有効にする設定が追加されていないか確認する。

記事本文で `<PositiveBox>` / `<NegativeBox>` をJSXとして書くことはしない。ディレクティブを追加するときは `DIRECTIVES` へ1エントリ足し、レンダリング用の `.astro` を作って両方の `components` マップへ渡す。マップへの追加を忘れるとビルドが `Expected component ... to be defined` で落ちる。`test/unit/contentLint.test.ts` が記事の `:::` 名を `DIRECTIVES` と突き合わせ、`test/domain/postToMarkdown.test.ts` が全エントリのMarkdown変換を検証する。

MDXから `server:defer` 付きのAstroコンポーネントを直接使えないため、`LinkCard.astro` / `Amzn.astro` はラッパーで、KVと外部APIにアクセスする実体は `LinkCardServer.astro` / `AmznServer.astro`。PAAPIデータはKVに12〜24時間のランダムなTTLでキャッシュする（同じ記事のカードが同時に失効してCreators APIの秒間上限を超えないようにするため）。

OGPの取得失敗は `src/server/domain/ogpFailurePolicy.ts` で原因別に扱う。404/410は7日、その他の4xxは1日で再取得し、通知は初回のみ。5xx・408・429・タイムアウトは連続失敗ごとに再取得間隔を10分→1時間→6時間→1日と延ばし（Retry-Afterがあれば最長1日まで従う）、通知は初回と1日以上続いた時の各1回。失敗記録（`failCount` / `firstFailedAt` / `retryAt`）はKVのOGPキャッシュに同居し、`retryAt` までは再取得しない。

### Cloudflare Workers

- vitestは `wrangler.jsonc` を直接参照する。`main` の `src/worker.ts` はAstroのビルド時生成モジュール（`virtual:astro-cloudflare:config`）に依存するため、テストから `exports.default.fetch()` などでWorkerを呼ぶとモジュールを解決できず失敗する。`@cloudflare/vitest-plugin` は `main` をWorkerが呼ばれた時点で読み込むので、Workerを呼ばないテストは影響を受けない。`@cloudflare/vitest-plugin` / `@astrojs/cloudflare` の更新時に、この制約が解消されていないか確認する
- Astroのセッション機能は使わないため `astro.config.ts` で `session: false` を指定している（astro 7.2.0 / `@astrojs/cloudflare` 14.2.0以降で有効）。これによりアダプタはSESSION KVバインディングを生成 `wrangler.json` へ注入せず、デプロイ時のKV自動プロビジョニングも起きず、セッションランタイムがWorkerバンドルから外れる
- `wrangler.jsonc` の `placement.region: "aws:ap-northeast-1"` で、Workerのfetchハンドラを東京近傍のデータセンターで実行している。Workerはリクエストを受けたcoloで動き、subrequestもそのcoloから出る。そのため米国・欧州のcoloでOGPを取得すると、Yahoo! JAPANの短縮URL（4〜5ホップのリダイレクト）が1ホップ0.5〜2.4秒かかってタイムアウトしたり、500や403（EEA・英国での提供停止）が返ったりしていた。placementはfetchハンドラ全てに適用されるので、国外からの `/post/*` とServer Islandsも東京経由で処理される。`placement.mode: "smart"` は採らない。複数拠点からの安定したトラフィックがないと配置判定されず、1% のリクエストは転送されないため

### AIエージェント向け Markdown 配信

`src/worker.ts` が `cf.verifiedBotCategory` / UA / `Accept: text/markdown` でAIエージェントを判定し、`/post/<slug>/` をSSRエンドポイント `/post/<slug>.md`（`src/pages/post/[...slug].md.ts`）へ内部リライトする。`wrangler.jsonc` の `assets.run_worker_first: ["/post/*"]` が前提。

MDX → Markdownの変換ロジックは `src/lib/postToMarkdown.ts`。レンダリング経路とは別実装なので、記事の拡張記法を増やしたらここも追随させる。

### タグと URL

`src/content.config.ts` のtagsは `z.string().array().min(1)` でenum検証がない。`src/pages/tag/[tag]/[page].astro` が全記事からタグを集めてページを生成するため、表記を間違えると孤立した `/tag/*` ページが静的生成される。タグは既存記事のfrontmatterにある表記から選び、新しいタグを勝手に追加しない。

レガシー URL（`/category/*`, `/categories/*`, `/search/label/*`、旧Bloggerの `.html`）のリダイレクトは `public/_redirects`。

## デプロイと自動化

- デプロイはGitHubリポジトリ連携でCloudflareが実行。ローカルから `wrangler deploy` はしない
- 予約投稿・予約マージは、PR本文の行頭に `/schedule <ISO 8601日時>` を書く。マージ自体は `.github/workflows/merge-schedule.yml`（`gr2m/merge-schedule-action`）が行う。起動元は2つある
  - 主経路: blog Workerの `scheduled`（`wrangler.jsonc` の `triggers.crons` で5分毎）が `src/lib/mergeSchedule.ts` で期日到来PRの有無を判定し、ある場合だけ `workflow_dispatch` で起動する。GitHub Actionsの `schedule` イベントは遅延・脱落が多く、指定時刻から1時間以上遅れていたため
  - 予備: workflowの `schedule`（毎時17分、UTC）
  - Worker側の判定はactionの `/(^|\n)\/schedule (.*)/` と `new Date()` 解釈、`time_zone: "UTC"` に揃えている。actionの入力や正規表現を変える場合は `mergeSchedule.ts` も合わせる
  - Workerは `GITHUB_MERGE_SCHEDULE_TOKEN`（fine-grained PAT、gentksb/blog限定、Actions: write / Pull requests: read）でGitHub APIを呼ぶ。API失敗時は、毎時最初の起動（UTCの0〜4分）に限って `SLACK_WEBHOOK_URL` へ通知する
- 週次の依存更新はclaude.aiのルーチン「blog依存関係の更新」が実行する。手順はルーチンのプロンプトが正で、リポジトリには置かない。ルーチンは状態ファイルを持たず、見送ったmajor更新は毎週判定し直す
- major更新の可否は `pnpm update --latest <pkg>` のpeer dependency警告で判定する（例: `@astrojs/check` が `typescript`、`@cloudflare/vitest-plugin` が `vitest` のmajorを制約する）。peerで判定できない保留だけを `pnpm-workspace.yaml` の `update.ignoreDeps` へ理由と解除条件のコメント付きで書く。pnpm 11.28.2では、この設定は `pnpm outdated` と引数なしの `pnpm update --latest` の両方に適用される
- pnpmのバージョンは `package.json` の `packageManager` が正。上げるときは `engines.pnpm`、`.devcontainer/devcontainer.json` のpnpm featureの `version`を同じ変更で揃える。pnpm 11以降は、ビルドスクリプトを持つ依存が `pnpm-workspace.yaml` の `allowBuilds` に無いと `pnpm install` が `ERR_PNPM_IGNORED_BUILDS` で失敗する
- `knip.json` の除外設定を触る際の判断材料は `.claude/rules/knip.md`（`paths` 指定で自動読み込み）
