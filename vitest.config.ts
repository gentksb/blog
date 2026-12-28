/// <reference types="vitest" />

import { cloudflareTest } from "@cloudflare/vitest-plugin"
import { defineConfig } from "vitest/config"
import * as path from "path"

export default defineConfig({
  plugins: [
    cloudflareTest({
      config: true
    })
  ],
  test: {
    testTimeout: 15000,
    // 既定では .css の中身が空になり、?raw で読めない
    css: { include: [/noto-sans-jp/] },
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@lib": path.resolve(__dirname, "./src/lib"),
      "@type": path.resolve(__dirname, "./@types")
    }
  }
})
