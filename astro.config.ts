import cloudflare from "@astrojs/cloudflare"
import { satteri } from "@astrojs/markdown-satteri"
import mdx from "@astrojs/mdx"
import react from "@astrojs/react"
import sitemap from "@astrojs/sitemap"
import { defineConfig } from "astro/config"
import pagefind from "astro-pagefind"
import tailwindcss from "@tailwindcss/vite"

import { ogImages } from "./src/integrations/ogImages"
import { mdxAutoImport } from "./src/plugins/mdx-auto-import"
import { directiveComponentPlugin } from "./src/plugins/satteri-directive-components"

// 本番ブランチのみ Cloudflare Image Resizing を使用
// （プレビュードメインでは cdn-cgi/image が 404 になるため）
const imageService =
  process.env.WORKERS_CI_BRANCH === "master" ? "cloudflare" : "passthrough"

// https://astro.build/config
export default defineConfig({
  site: "https://blog.gensobunya.net/",
  output: "server",
  outDir: "./dist/",
  adapter: cloudflare({
    imageService
  }),
  session: false,
  integrations: [
    mdx(),
    sitemap({
      filter: (page) =>
        !page.includes("/search/") && !/\/page\/1\/?$/.test(page)
    }),
    react(),
    ogImages(),
    pagefind()
  ],
  markdown: {
    processor: satteri({
      features: { directive: true },
      mdastPlugins: [directiveComponentPlugin()]
    })
  },
  vite: {
    environments: {
      ssr: { build: { sourcemap: true } }
    },
    plugins: [
      mdxAutoImport([
        "./src/components/mdx/LinkCard.astro",
        "./src/components/mdx/Amzn.astro",
        "./src/components/mdx/SimpleLinkCard.astro"
      ]),
      tailwindcss()
    ]
  }
})
