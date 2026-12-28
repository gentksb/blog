import fontCss from "@fontsource/noto-sans-jp/600.css?raw"
import { expect, test } from "vitest"
import {
  parseFontFaces,
  selectFontFiles
} from "../../src/integrations/ogImages/fontFaces"
import { postMdxSources } from "../helpers/mdxSources"

const css = `
@font-face { src: url(./a.woff2) format(woff2); unicode-range: U+20, U+410-44F; }
@font-face { src: url("./b.woff2") format("woff2"); unicode-range: U+0-FF, U+3000; }
`

test("@font-face からファイルと文字範囲を取り出す", () => {
  expect(parseFontFaces(css)).toEqual([
    {
      file: "./a.woff2",
      ranges: [
        [0x20, 0x20],
        [0x410, 0x44f]
      ]
    },
    {
      file: "./b.woff2",
      ranges: [
        [0x0, 0xff],
        [0x3000, 0x3000]
      ]
    }
  ])
})

test("範囲が重なる文字は後の @font-face を使い、ない文字は missing に入る", () => {
  const faces = parseFontFaces(css)
  expect(selectFontFiles(faces, "A B")).toEqual({
    files: ["./b.woff2"],
    missing: []
  })
  expect(selectFontFiles(faces, "Д🚲🚲")).toEqual({
    files: ["./a.woff2"],
    missing: ["🚲"]
  })
})

test("全記事の題名を OG 画像のフォントで表示できる", () => {
  const faces = parseFontFaces(fontCss)
  const titles = Object.values(postMdxSources).map(
    (source) => source.match(/^title:\s*(.*)$/m)?.[1] ?? ""
  )
  expect(titles.length).toBeGreaterThan(0)
  expect(titles).not.toContain("")
  expect(selectFontFiles(faces, titles.join("")).missing).toEqual([])
})
