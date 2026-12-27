import { env } from "cloudflare:workers"
import { afterEach, describe, expect, test, vi } from "vitest"
import {
  createAmazonAdapter,
  productCacheTtlSeconds,
  shouldNotifyFetchError
} from "../../src/server/adapters/amazonAdapter"
import { CreatorsApiThrottleError } from "../../src/server/services/getAmazonProductInfo"

const HOUR = 60 * 60

const itemsData = {
  itemsResult: {
    items: [{ asin: "B000000000", detailPageURL: "https://example.com" }]
  }
}

const createAdapter = () => {
  const logError = vi.fn(async () => {})
  const put = vi.fn(
    async (_key: string, _data: unknown, _ttl?: number): Promise<void> => {}
  )
  const adapter = createAmazonAdapter({
    cache: { get: async () => null, put },
    config: {
      credentialId: "dummy-id",
      credentialSecret: "dummy-secret",
      credentialVersion: "3.3",
      partnerTag: "dummy-22",
      marketplace: "www.amazon.co.jp"
    },
    logger: { logError },
    kv: env.PAAPI_DATASTORE
  })
  return { adapter, put, logError }
}

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await env.PAAPI_DATASTORE.delete("_creators_api_oauth_token_v3.3")
})

describe("productCacheTtlSeconds", () => {
  test.each([
    [0, 12 * HOUR],
    [0.5, 18 * HOUR],
    [0.999999, 24 * HOUR - 1]
  ])("乱数 %f のとき %i 秒を返す", (random, expected) => {
    expect(productCacheTtlSeconds(() => random)).toBe(expected)
  })

  test("cacheResult は既定の乱数で散らしたTTLで保存する", async () => {
    const { adapter, put } = createAdapter()
    const random = vi.spyOn(Math, "random")

    random.mockReturnValue(0)
    await adapter.cacheResult("B000000000", itemsData)
    random.mockReturnValue(0.5)
    await adapter.cacheResult("B000000000", itemsData)

    expect(put.mock.calls.map(([, , ttl]) => ttl)).toEqual([
      12 * HOUR,
      18 * HOUR
    ])
  })
})

// Creators API は商品を返せない場合も HTTP 200 を返す。成功扱いにすると空のカードがキャッシュされる
describe("getProductInfo", () => {
  test.each([
    ["正常", itemsData, true],
    [
      "errors と items の両方",
      {
        ...itemsData,
        errors: [{ code: "ItemNotAccessible", message: "not accessible" }]
      },
      false
    ],
    ["空の items", { itemsResult: { items: [] } }, false]
  ])("HTTP 200 の応答が%sなら ok は期待値どおり", async (_label, body, ok) => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ access_token: "token", expires_in: 3600 })
        )
        .mockResolvedValueOnce(Response.json(body))
    )

    const result = await createAdapter().adapter.getProductInfo("B000000000")

    expect(result.ok).toBe(ok)
  })
})

test("取得できない商品は1時間だけ保存する", async () => {
  const { adapter, put } = createAdapter()
  const data = { itemsResult: { items: [] } }

  await adapter.cacheFailure("B000000000", data)

  expect(put).toHaveBeenCalledWith("B000000000", data, HOUR)
})

describe("notifyFailure", () => {
  afterEach(async () => {
    const { keys } = await env.PAAPI_DATASTORE.list({
      prefix: "_amazon_notice_"
    })
    await Promise.all(keys.map(({ name }) => env.PAAPI_DATASTORE.delete(name)))
  })

  test("商品ごとの失敗は、同じ商品なら1回だけ通知する", async () => {
    const { adapter, logError } = createAdapter()
    const message = "Creators API returned no items"

    await adapter.notifyFailure("B000000000", message, "url")
    await adapter.notifyFailure("B000000000", message, "url")
    await adapter.notifyFailure("B000000001", message, "url")

    expect(logError).toHaveBeenCalledTimes(2)
    const { keys } = await env.PAAPI_DATASTORE.list({
      prefix: "_amazon_notice_"
    })
    expect(keys.every(({ expiration }) => expiration)).toBe(true)
  })

  test("HTTPエラーは商品が違っても同じステータスなら1回だけ通知する", async () => {
    const { adapter, logError } = createAdapter()

    await adapter.notifyFailure(
      "B000000000",
      "Creators API error: 403 a",
      "url"
    )
    await adapter.notifyFailure(
      "B000000001",
      "Creators API error: 403 b",
      "url"
    )
    await adapter.notifyFailure(
      "B000000001",
      "Creators API error: 500 b",
      "url"
    )

    expect(logError).toHaveBeenCalledTimes(2)
  })
})

describe("shouldNotifyFetchError", () => {
  test("再試行後も 429 が続いた失敗は通知しない", () => {
    expect(
      shouldNotifyFetchError(
        new CreatorsApiThrottleError("Creators API error: 429 (retries: 2)")
      )
    ).toBe(false)
  })

  test.each([
    new Error("Creators API error: 400 bad request (retries: 0)"),
    new Error("Failed to fetch access token: 401 denied"),
    "unexpected"
  ])("それ以外の失敗は通知する: %s", (error) => {
    expect(shouldNotifyFetchError(error)).toBe(true)
  })
})
