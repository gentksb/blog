export const prerender = true

import { getCollection } from "astro:content"
import type { OgImageSource } from "~/integrations/ogImages"

/** ビルド中に `ogImages` インテグレーションが読み、出力から削除する。公開はされない */
export async function GET() {
  const posts = await getCollection("post")
  const sources: OgImageSource[] = posts.map((post) => ({
    slug: post.id,
    title: post.data.title,
    coverPath: post.data.cover?.src ?? "/image/logo.png"
  }))
  return Response.json(sources)
}
