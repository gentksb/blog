interface PostLike {
  id: string
  data: { date: Date; tags: string[] }
}

export const pickRelatedPosts = <T extends PostLike>(
  posts: T[],
  tags: string[],
  selfId: string,
  limit = 4
): T[] =>
  posts
    .filter((post) => post.id !== selfId)
    .map((post) => ({
      post,
      score: post.data.tags.filter((t) => tags.includes(t)).length
    }))
    .filter(({ score }) => score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.post.data.date.valueOf() - a.post.data.date.valueOf()
    )
    .slice(0, limit)
    .map(({ post }) => post)
