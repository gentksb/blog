# 幻想サイクル（Genso Cycle）ブログ

Astro + Cloudflare Workers（Static Assets + KV）で動く自転車ブログ。ビルド・デプロイはCloudflare CLI（`cf`）で行う。記事は `src/content/post/<年>/<月>/*.mdx`。
フレームワーク・依存のバージョンは `package.json`、Workers側の構成は `cloudflare.config.ts` が正。`wrangler.jsonc` はvitest（`@cloudflare/vitest-plugin`）が参照するためだけに残しており、バインディングやcompatibility設定を変えたら両方を揃える。

Reactは `src/components/jsx/share.tsx` と `StickyToc.tsx` の2つだけ。他はAstroコンポーネントで実装する。

## コマンド

- `pnpm test:light` — シークレット不要。`*.credentialed.test.ts` だけを除外して残り全部を走らせる。Claude Code Webサンドボックスでは常にこちらを使う
- `pnpm test` — `*.credentialed.test.ts` を含み実Amazon APIを叩く。`PARTNER_TAG` / `CREATORS_CREDENTIAL_*` が必要でCI（lint-test.yml）専用。実APIや認証情報を要するテストを追加する場合はファイル名へ `.credentialed.test.ts` を付ける
- `pnpm lint:unused` — knip。`git push` 前に必須

フォーマッタはoxfmt（設定は `.oxfmtrc.json`）。Edit / WriteのPostToolUseフック（`.claude/settings.json`）が `pnpm lint:fix` で自動実行するので手動実行は不要。oxlintはフックの対象外のため、`.ts` / `.tsx` / `.astro` を変更したら `git push` 前に `pnpm lint` を実行する。oxlintが `.astro` で検査するのはfrontmatterと `<script>` だけで、テンプレート式は対象外。型情報付きのルールは `.astro` に適用されない。textlintはnpm scriptを持たずVS Code拡張から実行される。記事MDX（`src/content/post`）は `.oxfmtrc.json` の `ignorePatterns` 対象で整形されない。`pnpm typecheck` はターン終了時のStopフック（`.claude/settings.json`）で自動実行されるため、こちらも手動実行は基本不要。

## 領域別の注意点

`.claude/rules/` に `paths` 指定付きで置き、該当ファイルを扱うときに自動で読み込まれる。

- `mdx-content.md` — 記事MDXの拡張記法（JSX記法・コンテナディレクティブ）、LinkCard / Amznのサーバー実装、OGP失敗ポリシーの所在
- `workers.md` — vitestとWorkerの制約、`session: false`、`placement.region`、AIエージェント向けMarkdown配信
- `deps-and-automation.md` — 予約マージの起動経路、依存更新の判定、pnpmのバージョン管理
- `knip.md` — `knip.json` の除外設定の判断材料
- `design-system.md` — デザインシステムArtifactの所在、コードとの対応表、UI変更時の更新手順

## タグと URL

`src/content.config.ts` のtagsは `z.string().array().min(1)` でenum検証がない。`src/pages/tag/[tag]/[page].astro` が全記事からタグを集めてページを生成するため、表記を間違えると孤立した `/tag/*` ページが静的生成される。タグは既存記事のfrontmatterにある表記から選び、新しいタグを勝手に追加しない。

レガシー URL（`/category/*`, `/categories/*`, `/search/label/*`、旧Bloggerの `.html`）のリダイレクトは `public/_redirects`。

## デプロイ

- デプロイはGitHubリポジトリ連携でCloudflareが実行。ローカルから `cf deploy` / `wrangler deploy` はしない
- 予約投稿・予約マージは、PR本文の行頭に `/schedule <ISO 8601日時>` を書く
