import { describe, expect, it } from "vitest"
import { normalizeSearchTerm } from "@lib/normalizeSearchTerm"

describe("normalizeSearchTerm", () => {
  it.each([
    ["ｓｒａｍ", "sram"],
    ["Ｄｉ２", "Di2"],
    ["１．９５", "1.95"],
    ["Ｒ９１００－Ｐ", "R9100-P"],
    ["ｸﾗﾝｸ", "クランク"],
    ["ｸﾞﾗﾍﾞﾙ ﾁｭｰﾌﾞﾚｽ", "グラベル チューブレス"],
    ["１２速ﾎｲｰﾙ", "12速ホイール"]
  ])("全角英数記号と半角カナの %s を %s に揃える", (term, expected) => {
    expect(normalizeSearchTerm(term)).toBe(expected)
  })

  it.each(["", "SRAM", "シマノ クランク", "空気圧", "10℃", "42㎜", "①", "™"])(
    "全角・半角の違いではない %s は変えない",
    (term) => {
      expect(normalizeSearchTerm(term)).toBe(term)
    }
  )

  it("正規化済みの語を再度渡しても変わらない", () => {
    const once = normalizeSearchTerm("ｸﾞﾗﾍﾞﾙ　Ｄｉ２！")
    expect(normalizeSearchTerm(once)).toBe(once)
  })
})
