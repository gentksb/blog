export const prerender = true

import { formatInTimeZone } from "date-fns-tz"
import { timeOrderPosts as posts } from "@lib/timeOrderPosts"
import { featuredGroups } from "~/config"
import { PROFILE, SITE_TITLE, SITE_URL, STOREFRONT_LINKS } from "~/consts"

const SITE_DESCRIPTION_LLMS =
  "自転車（ロード・シクロクロス・グラベル・MTB）のレビューとレースレポートを中心とした個人ブログ。各記事は URL 末尾の `/` を `.md` に変えると Markdown で取得できます。このブログのコンテンツは、人間によって執筆されており、ファクトチェック、構文エラーなどのチェックもすべて人間のレビューを通しています。"

export function GET() {
  const lines: string[] = [
    `# ${SITE_TITLE}`,
    "",
    `> ${SITE_DESCRIPTION_LLMS}`,
    "",
    "## 筆者",
    "",
    "Gen。シクロクロスを中心にロードバイク・MTB・グラベルを走る。全日本選手権出場4回、現在はME2カテゴリー。機材レビューでは、メンテナンス頻度や施工の手間を含めて使い続けられるかを重視している。",
    "",
    `- X: https://x.com/${PROFILE.social.twitter}`,
    ...STOREFRONT_LINKS.map(
      (link) => `- ${link.label}（愛用機材）: ${link.url}`
    ),
    "",
    "## 特集",
    ""
  ]

  for (const group of featuredGroups) {
    lines.push(`### ${group.title}`, "")
    if (group.description) lines.push(group.description, "")
    for (const slug of group.slugs) {
      const post = posts.find((p) => p.id === slug)
      if (post) lines.push(`- [${post.data.title}](${SITE_URL}post/${slug}.md)`)
    }
    lines.push("")
  }

  lines.push("## 記事一覧", "")

  for (const post of posts) {
    const slug = post.id
    const dateStr = formatInTimeZone(post.data.date, "Asia/Tokyo", "yyyy-MM-dd")
    const tagsStr = post.data.tags.join(", ")
    lines.push(
      `- [${post.data.title}](${SITE_URL}post/${slug}.md): ${dateStr} / ${tagsStr}`
    )
  }

  lines.push("")

  return new Response(lines.join("\n"), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8"
    }
  })
}
