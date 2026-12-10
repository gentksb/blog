import { expect, test } from "vitest"
import { readingMinutes } from "../../src/lib/readingTime"

test("500文字で1分になる", () => {
  expect(readingMinutes("あ".repeat(500))).toBe(1)
})

test("短い本文でも1分を下回らない", () => {
  expect(readingMinutes("短い")).toBe(1)
})

test("コードフェンス・JSXタグ・URLは文字数に数えない", () => {
  const body = [
    "あ".repeat(1000),
    "```ts",
    "x".repeat(5000),
    "```",
    `<LinkCard url="https://example.com/${"y".repeat(3000)}" />`,
    `https://example.com/${"z".repeat(3000)}`
  ].join("\n")
  expect(readingMinutes(body)).toBe(2)
})

test("リンクはテキスト部分だけを数える", () => {
  expect(
    readingMinutes(
      `[${"あ".repeat(1500)}](https://example.com/${"a".repeat(5000)})`
    )
  ).toBe(3)
})
