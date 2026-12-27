import type { OgpData } from "@type/ogpData-type"
import type { OgpAdapter } from "../adapters/ogpAdapter"
import {
  type FailureRecord,
  longTermNoticeSuffix,
  shouldReuseFailure
} from "../domain/ogpFailurePolicy"
import { withSpan } from "./tracing"

/**
 * OGP を KV キャッシュから返し、無ければ取得して保存する。
 * キャッシュの判定結果は ogp.lookup スパンの cache.result に残す
 * - hit: 成功データを再利用
 * - negative_hit: 再取得時刻前の失敗を再利用（外部へは取りに行かない）
 * - stale_failure: 再取得時刻を過ぎた失敗があり、取り直した
 * - miss: 使えるデータがなく、取得した
 * @param url - リンク先 URL
 * @param adapter - OGP アダプター
 * @param env - Worker の env
 * @param notifyError - 通知が必要な失敗で呼ばれる
 * @returns OGP データ。取得に失敗した場合は ok: false
 */
export const lookupOgpData = (
  url: string,
  adapter: OgpAdapter,
  env: Env,
  notifyError: (message: string) => void
): Promise<OgpData> =>
  withSpan("ogp.lookup", async (span) => {
    span.setAttribute("ogp.host", new URL(url).hostname)

    const cached = await adapter.getCached(url)
    const now = Date.now()
    let previousFailure: FailureRecord | undefined

    if (cached && typeof cached === "object") {
      if (cached.ok || shouldReuseFailure(cached, now)) {
        span.setAttributes({
          "cache.result": cached.ok ? "hit" : "negative_hit",
          "ogp.fail_count": cached.failCount
        })
        return cached
      }
      if (
        cached.failCount !== undefined &&
        cached.firstFailedAt !== undefined &&
        cached.retryAt !== undefined
      ) {
        // 再取得時刻を過ぎた失敗キャッシュ。連続失敗の記録を引き継いで取り直す
        previousFailure = {
          status: cached.status,
          failCount: cached.failCount,
          firstFailedAt: cached.firstFailedAt,
          retryAt: cached.retryAt,
          longTermNotified: cached.longTermNotified
        }
      }
    }
    span.setAttribute(
      "cache.result",
      previousFailure ? "stale_failure" : "miss"
    )

    const ogpData = await adapter.getOgpData(url, env)
    if (ogpData.ok) {
      await adapter.cacheResult(url, ogpData)
      return ogpData
    }

    const plan = await adapter.cacheFailure(url, ogpData, previousFailure, now)
    span.setAttribute("ogp.fail_count", plan.record.failCount)
    const message = ogpData.error ?? "OGP fetch failed"
    console.warn(
      `LinkCard OGP fetch failed for ${url} (failure #${plan.record.failCount}): ${message}`
    )
    // 通知は初回と、一時的な失敗が長期化した時の各1回だけ
    if (plan.notice === "first") {
      notifyError(message)
    } else if (plan.notice === "long-term") {
      notifyError(`${message}\n${longTermNoticeSuffix(plan.record, now)}`)
    }
    return ogpData
  })
