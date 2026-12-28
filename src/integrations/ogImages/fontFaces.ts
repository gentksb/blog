export type FontFace = { file: string; ranges: [number, number][] }

/** CSS の @font-face ごとに、フォントファイルと unicode-range を取り出す */
export function parseFontFaces(css: string): FontFace[] {
  return css
    .split("@font-face")
    .slice(1)
    .map((block) => {
      const file = block.match(/url\(["']?(.+?)["']?\)/)?.[1]
      const unicodeRange = block.match(/unicode-range:\s*([^;}]+)/)?.[1]
      if (!file || !unicodeRange) {
        throw new Error(`Unexpected @font-face: ${block}`)
      }
      const ranges = unicodeRange.split(",").map((range): [number, number] => {
        const [start, end = start] = range
          .trim()
          .replace(/^U\+/i, "")
          .split("-")
        return [parseInt(start, 16), parseInt(end, 16)]
      })
      return { file, ranges }
    })
}

/** テキストの表示に必要なフォントファイルと、どのファイルにもない文字を返す */
export function selectFontFiles(
  faces: FontFace[],
  text: string
): { files: string[]; missing: string[] } {
  const files = new Set<string>()
  const missing = new Set<string>()
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    // 範囲が重なる文字は、ブラウザと同じく後に宣言された @font-face を使う
    const face = faces.findLast(({ ranges }) =>
      ranges.some(([start, end]) => start <= code && code <= end)
    )
    if (face) files.add(face.file)
    else missing.add(char)
  }
  return { files: [...files], missing: [...missing] }
}
