---
paths:
  - "src/content/post/**"
  - "src/lib/directives.ts"
  - "src/plugins/**"
  - "src/components/mdx/**"
  - "src/pages/post/**"
  - "src/pages/page/**"
  - "src/lib/postToMarkdown.ts"
  - "src/server/**"
  - "astro.config.ts"
---

# 記事 MDX の拡張記法

記事側にimportは書かない。記法は2通り。

- JSX記法（`<LinkCard>` `<Amzn>` `<SimpleLinkCard>`）: `src/plugins/mdx-auto-import.ts` が全MDXへimport文を注入する。対象一覧は `astro.config.ts` の `mdxAutoImport([...])` が正。増やすときは `knip.json` の `entry` も更新する
- コンテナディレクティブ記法（`:::positive` / `:::negative`）: 定義は `src/lib/directives.ts` の `DIRECTIVES` が単一の正で、コンポーネント名とMarkdown配信時の引用プレフィックスを持つ。satteriの `features.directive` が解析し、`src/plugins/satteri-directive-components.ts` が `DIRECTIVES` を引いてJSXノードへ変換、`src/pages/post/[...slug].astro` と `src/pages/page/[slug].astro` の `<Content components={{...}}>` がコンポーネントを解決する

satteriの `features.directive` はテキストディレクティブ（`:name`）とリーフディレクティブ（`::name`）も解析し、これらだけを無効化するオプションがない（satteri 0.11.7時点）。テキストディレクティブは `@astrojs/markdown-satteri` 0.5.0以降が、どのプラグインも処理しないものを原文へ戻すため、本文の `1:30` や `12:00` はそのまま表示される。リーフディレクティブは戻されず段落ごと消えるため、`satteri-directive-components.ts` が原文の文字列へ戻している。記事で使えるディレクティブはコンテナ記法だけ。satteri更新時に、コンテナ記法だけを有効にする設定が追加されていないか確認する。

記事本文で `<PositiveBox>` / `<NegativeBox>` をJSXとして書くことはしない。ディレクティブを追加するときは `DIRECTIVES` へ1エントリ足し、レンダリング用の `.astro` を作って両方の `components` マップへ渡す。マップへの追加を忘れるとビルドが `Expected component ... to be defined` で落ちる。`test/unit/contentLint.test.ts` が記事の `:::` 名を `DIRECTIVES` と突き合わせ、`test/domain/postToMarkdown.test.ts` が全エントリのMarkdown変換を検証する。

MDXから `server:defer` 付きのAstroコンポーネントを直接使えないため、`LinkCard.astro` / `Amzn.astro` はラッパーで、KVと外部APIにアクセスする実体は `LinkCardServer.astro` / `AmznServer.astro`。PAAPIデータはKVに12〜24時間のランダムなTTLでキャッシュする（同じ記事のカードが同時に失効してCreators APIの秒間上限を超えないようにするため）。

OGPの取得失敗は `src/server/domain/ogpFailurePolicy.ts` で原因別に扱う。
