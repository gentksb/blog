import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { availableParallelism } from "node:os"
import type { AstroIntegration } from "astro"
import { createOgImageRenderer } from "./render"

export type OgImageSource = {
  slug: string
  title: string
  /** 出力ディレクトリのルートからのパス */
  coverPath: string
}

/**
 * 全記事の `/post/<slug>/twitter-og.png` をビルド時に書き出す。
 * アダプタの事前レンダリングは workerd で動き、画像アセットも sharp も使えないため、Node で動く astro:build:done で生成する。
 */
export function ogImages(): AstroIntegration {
  return {
    name: "og-images",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const startedAt = performance.now()
        const sourcesUrl = new URL("og-images.json", dir)
        const sources: OgImageSource[] = JSON.parse(
          await readFile(sourcesUrl, "utf8")
        )
        await rm(sourcesUrl)

        const logo = await readFile(new URL("image/logo.png", dir))
        const render = await createOgImageRenderer(logo)

        const queue = sources.values()
        const worker = async () => {
          for (const { slug, title, coverPath } of queue) {
            const cover = await readFile(new URL(`.${coverPath}`, dir))
            const outDir = new URL(`post/${slug}/`, dir)
            await mkdir(outDir, { recursive: true })
            await writeFile(
              new URL("twitter-og.png", outDir),
              await render(title, cover)
            )
          }
        }
        await Promise.all(
          Array.from({ length: availableParallelism() }, worker)
        )

        const seconds = ((performance.now() - startedAt) / 1000).toFixed(1)
        logger.info(`${sources.length} images generated in ${seconds}s`)
      }
    }
  }
}
