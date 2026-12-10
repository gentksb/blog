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
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@lib": path.resolve(__dirname, "./src/lib"),
      "@type": path.resolve(__dirname, "./@types")
    }
  }
})
