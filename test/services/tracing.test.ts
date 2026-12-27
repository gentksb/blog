import { env } from "cloudflare:workers"
import type { OgpData } from "@type/ogpData-type"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import {
  createAmazonAdapter,
  createKVCacheAdapter
} from "../../src/server/adapters/amazonAdapter"
import { createOgpAdapter } from "../../src/server/adapters/ogpAdapter"
import { CreatorsApiThrottleError } from "../../src/server/services/getAmazonProductInfo"
import { getOgpMetaData } from "../../src/server/services/getOgpMetaData"
import { lookupAmazonProduct } from "../../src/server/services/lookupAmazonProduct"
import { lookupOgpData } from "../../src/server/services/lookupOgpData"
import { type RecordedSpan, recordSpans } from "../helpers/recordSpans"

let spans: RecordedSpan[]

beforeEach(() => {
  spans = recordSpans()
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("ogp.lookup", () => {
  const url = "https://shop.example.com/item"
  const HOUR = 60 * 60 * 1000

  const setup = (cached: OgpData | string | null, fetched: OgpData) => {
    const fetchOgpData = vi.fn(async () => fetched)
    const put = vi.fn(async () => {})
    const notifyError = vi.fn()
    const adapter = createOgpAdapter({
      cache: { get: async () => cached, put },
      config: { slackWebhookUrl: "" },
      logger: { logError: async () => {} },
      fetcher: { fetchOgpData }
    })
    return {
      run: () => lookupOgpData(url, adapter, env, notifyError),
      fetchOgpData,
      put,
      notifyError
    }
  }

  const failure = (retryAt: number): OgpData => ({
    ok: false,
    status: 503,
    failCount: 2,
    firstFailedAt: Date.now() - HOUR,
    retryAt
  })

  test("成功キャッシュは hit で、外部へ取りに行かない", async () => {
    const t = setup({ ok: true, ogpTitle: "cached" }, { ok: true })

    expect(await t.run()).toEqual({ ok: true, ogpTitle: "cached" })
    expect(t.fetchOgpData).not.toHaveBeenCalled()
    expect(spans[0]).toEqual({
      name: "ogp.lookup",
      attributes: { "ogp.host": "shop.example.com", "cache.result": "hit" }
    })
  })

  test("再取得時刻前の失敗は negative_hit で、外部へ取りに行かない", async () => {
    const t = setup(failure(Date.now() + HOUR), { ok: true })

    expect((await t.run()).ok).toBe(false)
    expect(t.fetchOgpData).not.toHaveBeenCalled()
    expect(spans[0].attributes).toMatchObject({
      "cache.result": "negative_hit",
      "ogp.fail_count": 2
    })
  })

  test("再取得時刻を過ぎた失敗は stale_failure で、連続失敗の記録を引き継ぐ", async () => {
    const t = setup(failure(Date.now() - 1000), { ok: false, status: 503 })

    await t.run()
    expect(t.fetchOgpData).toHaveBeenCalledOnce()
    expect(spans[0].attributes).toMatchObject({
      "cache.result": "stale_failure",
      "ogp.fail_count": 3
    })
  })

  test.each([null, "legacy text"])(
    "キャッシュが %j なら miss で、取得結果を保存する",
    async (cached) => {
      const t = setup(cached, { ok: true, ogpTitle: "fetched" })

      expect((await t.run()).ogpTitle).toBe("fetched")
      expect(t.put).toHaveBeenCalledOnce()
      expect(t.notifyError).not.toHaveBeenCalled()
      expect(spans[0].attributes["cache.result"]).toBe("miss")
    }
  )

  test("初回の失敗は通知する", async () => {
    const t = setup(null, { ok: false, status: 404, error: "HTTP 404" })

    await t.run()
    expect(t.notifyError).toHaveBeenCalledExactlyOnceWith("HTTP 404")
  })
})

describe("ogp.fetch", () => {
  test("HTTP エラーはステータスを error.type に残す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 403 }))
    )

    await getOgpMetaData("https://shop.example.com/item?id=1", env)

    expect(spans).toEqual([
      {
        name: "ogp.fetch",
        attributes: {
          "ogp.host": "shop.example.com",
          "http.response.status_code": 403,
          "error.type": "403"
        },
        status: "error"
      }
    ])
  })

  test("タイムアウトはエラー名を error.type に残す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("timed out", "TimeoutError")
      })
    )

    await getOgpMetaData("https://shop.example.com/", env)

    expect(spans[0].attributes).toEqual({
      "ogp.host": "shop.example.com",
      "error.type": "TimeoutError"
    })
  })
})

describe("amazon.lookup / amazon.get_product", () => {
  const asin = "B0TRACE001"
  const tokenKey = "_creators_api_oauth_token_v3.3"
  const product = { asin, detailPageURL: "https://example.com" }

  const lookup = (notifyError = vi.fn()) =>
    lookupAmazonProduct(
      asin,
      createAmazonAdapter({
        cache: createKVCacheAdapter(env.PAAPI_DATASTORE),
        config: {
          credentialId: "dummy-id",
          credentialSecret: "dummy-secret",
          credentialVersion: "3.3",
          partnerTag: "dummy-22",
          marketplace: "www.amazon.co.jp"
        },
        logger: { logError: async () => {} },
        kv: env.PAAPI_DATASTORE
      }),
      notifyError
    )

  const stubApi = (...getItems: Response[]) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ access_token: "secret-token", expires_in: 3600 })
      )
    for (const response of getItems) fetchMock.mockResolvedValueOnce(response)
    vi.stubGlobal("fetch", fetchMock)
  }

  afterEach(async () => {
    await env.PAAPI_DATASTORE.delete(asin)
    await env.PAAPI_DATASTORE.delete(tokenKey)
  })

  test("miss は取得して保存し、2回目は hit でスパンが1つだけになる", async () => {
    stubApi(Response.json({ itemsResult: { items: [product] } }))

    await lookup()
    expect(spans).toEqual([
      {
        name: "amazon.lookup",
        attributes: { "amazon.asin": asin, "cache.result": "miss" }
      },
      {
        name: "amazon.get_product",
        attributes: {
          "amazon.asin": asin,
          "amazon.token.cache_result": "miss",
          "amazon.retry_count": 0,
          "http.response.status_code": 200
        }
      }
    ])

    spans.length = 0
    expect((await lookup()).itemsResult.items[0].asin).toBe(asin)
    expect(spans).toEqual([
      {
        name: "amazon.lookup",
        attributes: { "amazon.asin": asin, "cache.result": "hit" }
      }
    ])
  })

  test("HTTP 200 で返る失敗を error として残して通知し、2回目は negative_hit で API を呼ばない", async () => {
    stubApi(
      Response.json({
        errors: [{ code: "ItemNotAccessible", message: "not accessible" }],
        itemsResult: { items: [] }
      })
    )
    const notifyError = vi.fn()

    await lookup(notifyError)

    expect(spans[1]).toMatchObject({
      status: "error",
      attributes: {
        "http.response.status_code": 200,
        "error.type": "ItemNotAccessible"
      }
    })
    expect(notifyError).toHaveBeenCalledOnce()

    spans.length = 0
    await lookup(notifyError)
    expect(spans).toEqual([
      {
        name: "amazon.lookup",
        attributes: { "amazon.asin": asin, "cache.result": "negative_hit" }
      }
    ])
    expect(notifyError).toHaveBeenCalledOnce()
  })

  test("429 が続いた失敗は再試行回数つきで残す", async () => {
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      handler: () => void
    ) => {
      handler()
      return 0
    }) as unknown as typeof setTimeout)
    const throttled = () => new Response("throttled", { status: 429 })
    stubApi(throttled(), throttled(), throttled())

    await expect(lookup()).rejects.toThrow(CreatorsApiThrottleError)

    expect(spans[1]).toMatchObject({
      status: "error",
      attributes: {
        "amazon.retry_count": 2,
        "http.response.status_code": 429,
        "error.type": "CreatorsApiThrottleError"
      }
    })
  })

  test("401 で取り直したトークンは amazon.token.rejected に残す", async () => {
    await env.PAAPI_DATASTORE.put(
      tokenKey,
      JSON.stringify({ accessToken: "old", expiresAt: Date.now() + 60_000 })
    )
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response("expired", { status: 401 }))
        .mockResolvedValueOnce(
          Response.json({ access_token: "secret-token", expires_in: 3600 })
        )
        .mockResolvedValueOnce(
          Response.json({ itemsResult: { items: [product] } })
        )
    )

    await lookup()

    expect(spans[1].status).toBeUndefined()
    expect(spans[1].attributes).toMatchObject({
      "amazon.token.rejected": true,
      "amazon.token.cache_result": "miss",
      "http.response.status_code": 200
    })
  })

  test("認証情報とトークンを属性に含めない", async () => {
    stubApi(Response.json({ itemsResult: { items: [product] } }))

    await lookup()

    expect(JSON.stringify(spans)).not.toMatch(/secret|dummy/)
  })
})
