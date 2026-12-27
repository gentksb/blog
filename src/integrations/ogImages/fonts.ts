import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import type { Font } from "satori"
import { parseFontFaces, selectFontFiles } from "./fontFaces"

/**
 * テキストに必要なフォントファイルだけを読み込む関数を作る。
 * 全体をまとめた japanese-600-normal.woff2 は「→」「①」「～」などを含まないため、分割ファイルを使う。
 */
export async function createFontLoader(): Promise<
  (text: string) => Promise<Font[]>
> {
  const cssPath = createRequire(import.meta.url).resolve(
    "@fontsource/noto-sans-jp/600.css"
  )
  const faces = parseFontFaces(await readFile(cssPath, "utf8"))
  const loaded = new Map<string, Promise<Font>>()

  const load = (file: string): Promise<Font> => {
    const cached = loaded.get(file)
    if (cached) return cached
    // satori は同じ名前とウェイトのフォントを1つしか使わないため、ファイルごとに別名を付ける
    const font = readFile(join(dirname(cssPath), file)).then((data): Font => ({
      name: file,
      data,
      weight: 600,
      style: "normal"
    }))
    loaded.set(file, font)
    return font
  }

  return async (text) => {
    const { files, missing } = selectFontFiles(faces, text)
    if (missing.length > 0) {
      console.warn(
        `[og-images] フォントにない文字「${missing.join("")}」: ${text}`
      )
    }
    return Promise.all(files.map(load))
  }
}
