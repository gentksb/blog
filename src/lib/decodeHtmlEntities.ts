const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–"
}

/**
 * HTMLの文字参照を1回だけ復号する。
 * 順に置換すると `&amp;lt;` が `<` まで二重に復号されるため、1つの正規表現で処理する。
 * 範囲外の数値参照と未知の名前は原文のまま残す
 */
export const decodeHtmlEntities = (text: string): string =>
  text.replace(
    /&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi,
    (match, decimal?: string, hex?: string, name?: string) => {
      if (name)
        return Object.hasOwn(NAMED_ENTITIES, name)
          ? NAMED_ENTITIES[name]
          : match
      const code = decimal ? Number(decimal) : Number.parseInt(hex ?? "", 16)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
  )
