import { expect, test } from "vitest"
import { pickRelatedPosts } from "../../src/lib/relatedPosts"

const post = (id: string, tags: string[], date: string) => ({
  id,
  data: { tags, date: new Date(date) }
})

const posts = [
  post("self", ["A", "B"], "2024-01-01"),
  post("one-tag-new", ["A"], "2024-06-01"),
  post("two-tags-old", ["A", "B"], "2020-01-01"),
  post("one-tag-old", ["B"], "2021-01-01"),
  post("unrelated", ["C"], "2024-12-01")
]

test("一致タグ数の多い順、同数なら新しい順に並べ、自身と無関係な記事を除く", () => {
  expect(pickRelatedPosts(posts, ["A", "B"], "self").map((p) => p.id)).toEqual([
    "two-tags-old",
    "one-tag-new",
    "one-tag-old"
  ])
})

test("件数の上限を指定できる", () => {
  expect(pickRelatedPosts(posts, ["A", "B"], "self", 1)).toHaveLength(1)
})
