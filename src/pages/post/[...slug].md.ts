export const prerender = false

import { getEntry } from "astro:content"
import { env } from "cloudflare:workers"
import type { APIContext } from "astro"
import { postToMarkdown } from "@lib/postToMarkdown"
import { pickRelatedPosts } from "@lib/relatedPosts"
import { timeOrderPosts } from "@lib/timeOrderPosts"
import { SITE_URL } from "~/consts"

export async function GET({ params, site }: APIContext) {
  const slug = params.slug

  if (!slug) {
    return new Response("Not Found", {
      status: 404,
      headers: { "Content-Type": "text/plain" }
    })
  }

  const entry = await getEntry("post", slug)

  if (!entry) {
    return new Response("Not Found", {
      status: 404,
      headers: { "Content-Type": "text/plain" }
    })
  }

  if (entry.body === undefined) {
    return new Response("Not Found", {
      status: 404,
      headers: { "Content-Type": "text/plain" }
    })
  }

  const siteUrl = site?.href ?? SITE_URL
  const partnerTag = env.PARTNER_TAG ?? ""

  const markdown = postToMarkdown({
    slug,
    title: entry.data.title,
    date: entry.data.date,
    tags: entry.data.tags,
    updated: entry.data.updated,
    summary: entry.data.summary,
    related: pickRelatedPosts(timeOrderPosts, entry.data.tags, slug).map(
      (p) => ({
        title: p.data.title,
        slug: p.id
      })
    ),
    body: entry.body,
    siteUrl,
    partnerTag
  })

  return new Response(markdown, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=3600"
    }
  })
}
