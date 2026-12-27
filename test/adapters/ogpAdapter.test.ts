import { env } from "cloudflare:workers"
import { expect, test } from "vitest"
import {
  createOgpAdapter,
  createOgpKVCacheAdapter
} from "../../src/server/adapters/ogpAdapter"

const HOUR = 60 * 60

// KV には JSON 化前の生文字列で保存された旧データが残っている可能性がある。
// kv.get(key, "json") は非 JSON 値に対して SyntaxError を投げるため、
// アダプタがテキスト形式で読み直せることを確認する
test("JSONとして解釈できないレガシー値はテキストとして読み出す", async () => {
  const cache = createOgpKVCacheAdapter(env.OGP_DATASTORE)
  const key = `legacy-plain-text-${Date.now()}`

  await env.OGP_DATASTORE.put(key, "plain legacy text")
  try {
    expect(await cache.get(key)).toBe("plain legacy text")
  } finally {
    await env.OGP_DATASTORE.delete(key)
  }
})

test("保存した OGP データを期限付きで書き込み、オブジェクトとして読み出す", async () => {
  const cache = createOgpKVCacheAdapter(env.OGP_DATASTORE)
  const key = `ttl-${Date.now()}`

  await cache.put(key, { ok: true, ogpTitle: "題名" }, 600)
  try {
    expect(await cache.get(key)).toEqual({ ok: true, ogpTitle: "題名" })
    const { keys } = await env.OGP_DATASTORE.list({ prefix: key })
    expect(keys[0].expiration).toBeGreaterThan(Date.now() / 1000)
  } finally {
    await env.OGP_DATASTORE.delete(key)
  }
})

// 原因別の判定はドメイン層のテストで網羅し、ここではKVへの保存内容だけを確認する
test("失敗は再取得時刻つきで保存し、Retry-After は保存しない", async () => {
  const puts: Array<{ key: string; data: unknown; ttl?: number }> = []
  const adapter = createOgpAdapter({
    cache: {
      get: async () => null,
      put: async (key, data, ttl) => {
        puts.push({ key, data, ttl })
      }
    },
    config: { slackWebhookUrl: "" },
    logger: { logError: async () => {} },
    fetcher: { fetchOgpData: async () => ({ ok: false }) }
  })
  const now = Date.UTC(2026, 11, 2)
  const firstFailedAt = now - 10 * 60 * 1000

  const plan = await adapter.cacheFailure(
    "https://example.com/",
    { ok: false, status: 503, retryAfterSeconds: 2 * HOUR, error: "HTTP 503" },
    { status: 503, failCount: 1, firstFailedAt, retryAt: now },
    now
  )

  // 前回の記録を引き継ぐため、2回目の失敗では通知しない
  expect(plan.notice).toBeNull()
  expect(puts).toEqual([
    {
      key: "https://example.com/",
      data: {
        ok: false,
        status: 503,
        error: "HTTP 503",
        failCount: 2,
        firstFailedAt,
        retryAt: now + 2 * HOUR * 1000
      },
      ttl: plan.kvTtlSeconds
    }
  ])
})
