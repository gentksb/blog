import type { AmazonAdapter } from "../adapters/amazonAdapter"
import {
  type CreatorsApiItemsResponse,
  describeItemsResponseError
} from "./getAmazonProductInfo"
import { withSpan } from "./tracing"

/**
 * 商品データを KV キャッシュから返し、無ければ Creators API から取得して保存する。
 * キャッシュの判定結果は amazon.lookup スパンの cache.result に残す
 * - hit: 商品データを再利用
 * - negative_hit: 商品を返せなかった応答を再利用（APIは呼ばない）
 * - miss: キャッシュがなく、APIから取得した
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
    if (cached) {
      span.setAttribute(
        "cache.result",
        describeItemsResponseError(cached) ? "negative_hit" : "hit"
      )
      return cached
    }
    span.setAttribute("cache.result", "miss")

    const result = await adapter.getProductInfo(asin)
    if (result.ok) {
      await adapter.cacheResult(asin, result.data)
    } else {
      // 保存しないと、取得できない商品のカードを表示するたびにAPIを呼ぶ
      await adapter.cacheFailure(asin, result.data)
      console.warn(`Amzn lookup failed for ASIN ${asin}: ${result.error}`)
      notifyError(result.error)
    }
    return result.data
  })
