import { describe, expect, test } from "vitest"
import {
  productCacheTtlSeconds,
  shouldNotifyFetchError
} from "../../src/server/adapters/amazonAdapter"
import { CreatorsApiThrottleError } from "../../src/server/services/getAmazonProductInfo"

const HOUR = 60 * 60

describe("productCacheTtlSeconds", () => {
  test.each([
    [0, 12 * HOUR],
    [0.5, 18 * HOUR],
    [0.999999, 24 * HOUR - 1]
  ])("乱数 %f のとき %i 秒を返す", (random, expected) => {
    expect(productCacheTtlSeconds(() => random)).toBe(expected)
  })

  test("既定の乱数でも12〜24時間に収まる", () => {
    for (let i = 0; i < 100; i++) {
      const ttl = productCacheTtlSeconds()
      expect(ttl).toBeGreaterThanOrEqual(12 * HOUR)
      expect(ttl).toBeLessThan(24 * HOUR)
    }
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
