---
paths:
  - "src/styles/**"
  - "src/components/**"
  - "src/layouts/**"
  - "src/pages/**/*.astro"
---

# デザインシステム

画面の仕様はデザインシステムのArtifactにまとめている。

- URL: https://claude.ai/artifact/VmCgDcm7ospNcibYnM6NWz
- slug: `e8ebcdd6-530e-4fc6-a86e-f27dfbbad9a7`（claude-artifacts MCPの `read_file` / `publish_files` で読み書きする）
- 公開範囲は所有者のみ。claude-artifacts MCPが使えないセッション（Claude Code Webサンドボックスなど）では読めないので、読めないまま仕様を推測で補わない

## 正本の扱い

マージ済みのコードを正本とし、Artifactはコードに合わせて更新する。Artifactだけを先に変えた場合は、実装するまで「未実装」と分かるようにREADMEへ書く。

UIを変更するPRでは、同じ作業の中でArtifactの該当ファイルも更新する。更新したら `project/design-system.json` の `lastChange` を書き換え、`project/tokens.json` の `meta.ref` をマージ後のコミットに合わせる。

## 対応表

| コード                                            | Artifact（`project/` 配下）                                     |
| ------------------------------------------------- | --------------------------------------------------------------- |
| `src/styles/global.css` の `@theme`               | `tokens.json`（色・フォント・影）、`README.md` の配色と文字の節 |
| `ArticleHeader.astro`                             | `components/ArticleHeader/`                                     |
| `ChapterList.astro`                               | `components/ChapterList/`                                       |
| `SectionBar.astro`                                | `components/SectionBar/`                                        |
| `PostCard.astro`、`CoverImage.astro`              | `components/PostCard/`                                          |
| `PostListItem.astro`                              | `components/PostListItem/`                                      |
| `SectionHeader.astro`                             | `components/SectionHeader/`                                     |
| `AuthorCard.astro`                                | `components/AuthorCard/`                                        |
| `StorefrontCard.astro`                            | `components/StorefrontLinks/`                                   |
| `TopTags.astro`                                   | `components/Tag/`                                               |
| `Header.astro`、`HeaderSearch.astro`              | `components/SiteHeader/`                                        |
| `Footer.astro`                                    | `components/Footer/`                                            |
| `mdx/LinkCard.astro`、`mdx/SimpleLinkCard.astro`  | `components/LinkCard/`                                          |
| `mdx/PositiveBox.astro`、`mdx/NegativeBox.astro`  | `components/Callout/`                                           |
| `mdx/MdxH2.astro` ほか見出し                      | `components/HeadingAnchor/`                                     |
| `src/pages/index.astro`、`FeaturedGroups.astro`   | `components/TopPageDesktop/`、`components/TopPageMobile/`       |
| `src/layouts/BlogPost.astro`、`jsx/StickyToc.tsx` | `components/ArticlePageMobile/`                                 |

Artifactの `components/bundle.css` はプレビュー専用の手書きCSSで、サイトのビルドには使わない。トークンの値を変えたら `bundle.css` の同じ値も直す。

Artifactのファイル構成と書き込み順の決まり（`design-system.json` は最後に1回だけ送る、など）は、Artifact内の `SKILL.md` に従う。
