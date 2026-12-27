import { describe, expect, it } from "vitest"
import { normalizeSearchTerm } from "@lib/normalizeSearchTerm"

describe("normalizeSearchTerm", () => {
  it.each([
    ["Ｄｉ２", "Di2"],
    ["Ｒ９１００－Ｐ １．９５", "R9100-P 1.95"],
    ["ｸﾞﾗﾍﾞﾙ ﾁｭｰﾌﾞﾚｽ", "グラベル チューブレス"]
  ])("全角英数記号と半角カナの %s を %s に揃える", (term, expected) => {
    expect(normalizeSearchTerm(term)).toBe(expected)
  })

  it("全角・半角の違いではない文字は変えない", () => {
    expect(normalizeSearchTerm("10℃ 42㎜ ① ™")).toBe("10℃ 42㎜ ① ™")
  })
})
