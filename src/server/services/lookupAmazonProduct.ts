import type { AmazonAdapter } from "../adapters/amazonAdapter"
import type { CreatorsApiItemsResponse } from "./getAmazonProductInfo"
import { withSpan } from "./tracing"

/**
 * 商品データを KV キャッシュから返し、無ければ Creators API から取得して保存する。
 * キャッシュの判定結果は amazon.lookup スパンの cache.result（hit / miss）に残す
 * @param asin - 商品の ASIN
 * @param adapter - Amazon アダプター
 * @param notifyError - API が HTTP 200 で失敗を返したときに呼ばれる
 * @returns Creators API のレスポンス。商品を含まない場合がある
 */
export const lookupAmazonProduct = (
  asin: string,
  adapter: AmazonAdapter,
  notifyError: (message: string) => void
): Promise<CreatorsApiItemsResponse> =>
  withSpan("amazon.lookup", async (span) => {
    span.setAttribute("amazon.asin", asin)

    const cached = await adapter.getCached(asin)
    span.setAttribute("cache.result", cached ? "hit" : "miss")
    if (cached) return cached

    const result = await adapter.getProductInfo(asin)
    if (result.ok) {
      await adapter.cacheResult(asin, result.data)
    } else {
      console.warn(`Amzn lookup failed for ASIN ${asin}: ${result.error}`)
      notifyError(result.error)
    }
    return result.data
  })
