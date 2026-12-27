import { env } from "cloudflare:workers"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import {
  CreatorsApiThrottleError,
  getAmazonProductInfo
} from "../../src/server/services/getAmazonProductInfo"

const config = {
  credentialId: "dummy-id",
  credentialSecret: "dummy-secret",
  credentialVersion: "3.3",
  partnerTag: "dummy-22",
  marketplace: "www.amazon.co.jp",
  kv: env.PAAPI_DATASTORE
}

const tokenResponse = () =>
  Response.json({ access_token: "token", expires_in: 3600 })

const throttleResponse = () =>
  Response.json(
    { message: "Request rate limit exceeded.", type: "ThrottleException" },
    { status: 429 }
  )

const itemsResponse = () =>
  Response.json({
    itemsResult: {
      items: [{ asin: "B000000000", detailPageURL: "https://example.com" }]
    }
  })

const getItemsCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/getItems"))

let backoffDelays: number[]

beforeEach(() => {
  // 待ち時間だけ記録して即時に進め、テストが実時間で待たないようにする
  backoffDelays = []
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((
    handler: () => void,
    ms?: number
  ) => {
    backoffDelays.push(ms ?? 0)
    handler()
    return 0
  }) as typeof setTimeout)
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "info").mockImplementation(() => {})
})

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await env.PAAPI_DATASTORE.delete("_creators_api_oauth_token_v3.3")
})

describe("getAmazonProductInfo の再試行", () => {
  test.each([429, 503])(
    "getItems が %i の後に 200 を返せば商品データを返す",
    async (status) => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(tokenResponse())
        .mockResolvedValueOnce(
          status === 429
            ? throttleResponse()
            : new Response("unavailable", { status })
        )
        .mockResolvedValueOnce(itemsResponse())
      vi.stubGlobal("fetch", fetchMock)

      const res = await getAmazonProductInfo("B000000000", config)

      expect(res.itemsResult.items[0].asin).toBe("B000000000")
      expect(getItemsCalls(fetchMock)).toHaveLength(2)
      // 秒間上限の同じ集計枠へ再送しないよう最低1秒空ける
      expect(backoffDelays).toHaveLength(1)
      expect(backoffDelays[0]).toBeGreaterThanOrEqual(1000)
    }
  )

  test("429 が続くと 2 回再試行した後に再試行回数付きで失敗する", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(tokenResponse())
      .mockImplementation(async () => throttleResponse())
    vi.stubGlobal("fetch", fetchMock)

    const result = getAmazonProductInfo("B000000000", config)
    await expect(result).rejects.toThrow(
      /^Creators API error: 429 .*\(retries: 2\)$/
    )
    // 通知を抑えられるよう秒間上限による失敗を他の失敗と区別する
    await expect(result).rejects.toBeInstanceOf(CreatorsApiThrottleError)
    expect(getItemsCalls(fetchMock)).toHaveLength(3)
    expect(backoffDelays).toHaveLength(2)
    expect(backoffDelays[1]).toBeGreaterThanOrEqual(1000)
  })

  test("400 は再試行せずに失敗する", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(new Response("bad request", { status: 400 }))
    vi.stubGlobal("fetch", fetchMock)

    const result = getAmazonProductInfo("B000000000", config)
    await expect(result).rejects.toThrow(
      "Creators API error: 400 bad request (retries: 0)"
    )
    await expect(result).rejects.not.toBeInstanceOf(CreatorsApiThrottleError)
    expect(getItemsCalls(fetchMock)).toHaveLength(1)
  })

  test("トークン取得の失敗は再試行せずに失敗する", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("denied", { status: 401 }))
    vi.stubGlobal("fetch", fetchMock)

    await expect(getAmazonProductInfo("B000000000", config)).rejects.toThrow(
      "Failed to fetch access token: 401 denied"
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("アクセストークンのキャッシュ", () => {
  const fetchWithToken = (validTokens: string[]) => {
    let issued = 0
    return vi.fn(async (url: string, init: RequestInit) => {
      if (!url.endsWith("/getItems")) {
        issued += 1
        return Response.json({
          access_token: `token${issued}`,
          expires_in: 3600
        })
      }
      const token = new Headers(init.headers)
        .get("authorization")
        ?.replace("Bearer ", "")
      return validTokens.includes(token ?? "")
        ? itemsResponse()
        : new Response("unauthorized", { status: 401 })
    })
  }
  const tokenCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.filter(([url]) => !String(url).endsWith("/getItems"))

  test("2回目の商品取得ではトークンを取り直さない", async () => {
    const fetchMock = fetchWithToken(["token1"])
    vi.stubGlobal("fetch", fetchMock)

    await getAmazonProductInfo("B000000000", config)
    await getAmazonProductInfo("B000000000", config)

    expect(tokenCalls(fetchMock)).toHaveLength(1)
  })

  test("保存済みトークンが401になったら取り直して1回だけやり直す", async () => {
    const fetchMock = fetchWithToken(["token2"])
    vi.stubGlobal("fetch", fetchMock)

    const res = await getAmazonProductInfo("B000000000", config)

    expect(res.itemsResult.items[0].asin).toBe("B000000000")
    expect(tokenCalls(fetchMock)).toHaveLength(2)
    expect(getItemsCalls(fetchMock)).toHaveLength(2)
  })

  test("取り直しても401なら失敗する", async () => {
    const fetchMock = fetchWithToken([])
    vi.stubGlobal("fetch", fetchMock)

    await expect(getAmazonProductInfo("B000000000", config)).rejects.toThrow(
      "Creators API error: 401"
    )
    expect(getItemsCalls(fetchMock)).toHaveLength(2)
  })
})
