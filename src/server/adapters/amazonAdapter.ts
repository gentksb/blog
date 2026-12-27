/**
 * Amazon アダプター層
 * 依存性注入を通じて外部依存を処理
 */

import type { CreatorsApiItemsResponse } from "../services/getAmazonProductInfo"
import {
  CreatorsApiThrottleError,
  describeItemsResponseError,
  getAmazonProductInfo
} from "../services/getAmazonProductInfo"

/**
 * Amazon API用の設定インターフェース
 */
export interface AmazonConfig {
  credentialId: string
  credentialSecret: string
  credentialVersion: string
  partnerTag: string
  marketplace: string
}

/**
 * Amazon商品データを保存するためのキャッシュインターフェース
 */
export interface CacheAdapter {
  get: (key: string) => Promise<CreatorsApiItemsResponse | null>
  put: (
    key: string,
    data: CreatorsApiItemsResponse,
    ttl?: number
  ) => Promise<void>
}

/**
 * エラー報告用のロガーインターフェース
 */
export interface LoggerAdapter {
  logError: (message: string, url: string) => Promise<void>
}

/**
 * 商品取得の結果。API がエラーや空 items を HTTP 200 で返すため、
 * 呼び出し側がキャッシュ可否と通知要否を判断できるよう成否を分離する
 */
export type AmazonProductResult =
  | { ok: true; data: CreatorsApiItemsResponse }
  | { ok: false; data: CreatorsApiItemsResponse; error: string }

/**
 * 全ての外部依存をカプセル化するAmazonサービスアダプター
 */
export interface AmazonAdapter {
  getProductInfo: (asin: string) => Promise<AmazonProductResult>
  getCached: (asin: string) => Promise<CreatorsApiItemsResponse | null>
  cacheResult: (asin: string, data: CreatorsApiItemsResponse) => Promise<void>
  cacheFailure: (asin: string, data: CreatorsApiItemsResponse) => Promise<void>
  notifyFailure: (asin: string, message: string, url: string) => Promise<void>
}

const HOUR = 60 * 60
/** 商品を返せない応答の保持時間。APIの一時的な障害も含み得るため、成功時より短くする */
const FAILURE_CACHE_TTL_SECONDS = HOUR
/** 同じ失敗を再び通知するまでの時間 */
const NOTICE_INTERVAL_SECONDS = 24 * HOUR

/**
 * 通知の重複を判定するKVキー。
 * 認証エラーなどHTTPエラーは全カードで同時に起きるため、ASINではなくステータスでまとめる
 */
const noticeKeyFor = (asin: string, message: string): string => {
  const httpError = message.match(/^[\w ]+: \d{3}\b/)?.[0]
  return `_amazon_notice_${httpError ?? asin}`
}
const PRODUCT_CACHE_TTL_MIN_SECONDS = 12 * HOUR
const PRODUCT_CACHE_TTL_MAX_SECONDS = 24 * HOUR

/**
 * 商品キャッシュのTTL（12〜24時間の一様乱数）。
 * 同じ記事のカードは同じ訪問でまとめてキャッシュされるため、TTLが固定だと同時に失効し、
 * 次の訪問でカード枚数分の getItems が同時に飛んで Creators API の秒間上限（初期1TPS）を超える。
 * 失効時刻をカードごとにずらして同時呼び出しを減らす
 * @param random - 0以上1未満の乱数を返す関数。テストで差し替える
 * @returns TTL（秒）
 */
export const productCacheTtlSeconds = (random = Math.random): number =>
  PRODUCT_CACHE_TTL_MIN_SECONDS +
  Math.floor(
    random() * (PRODUCT_CACHE_TTL_MAX_SECONDS - PRODUCT_CACHE_TTL_MIN_SECONDS)
  )

/**
 * 商品取得で投げられたエラーを Slack へ通知するかを判定する。
 * 再試行しても 429 が続いた失敗はキャッシュされず次の閲覧で取り直されるうえ、
 * 記事やコードの修正では解消しないため通知しない（Workers Logs には warn で残す）
 * @param error - getProductInfo が投げた値
 * @returns 通知する場合 true
 */
export const shouldNotifyFetchError = (error: unknown): boolean =>
  !(error instanceof CreatorsApiThrottleError)

/**
 * 注入された依存関係を持つAmazonアダプターを作成
 * @param deps - キャッシュ、設定、ロガー、KVを含む依存関係
 * @returns Amazonアダプターインスタンス
 * @public
 */
export const createAmazonAdapter = (deps: {
  cache: CacheAdapter
  config: AmazonConfig
  logger: LoggerAdapter
  kv: KVNamespace
}): AmazonAdapter => {
  return {
    async getProductInfo(asin: string): Promise<AmazonProductResult> {
      const data = await getAmazonProductInfo(asin, {
        credentialId: deps.config.credentialId,
        credentialSecret: deps.config.credentialSecret,
        credentialVersion: deps.config.credentialVersion,
        partnerTag: deps.config.partnerTag,
        marketplace: deps.config.marketplace,
        kv: deps.kv
      })

      const error = describeItemsResponseError(data)
      return error ? { ok: false, data, error } : { ok: true, data }
    },

    async getCached(asin: string): Promise<CreatorsApiItemsResponse | null> {
      return await deps.cache.get(asin)
    },

    async cacheResult(
      asin: string,
      data: CreatorsApiItemsResponse
    ): Promise<void> {
      await deps.cache.put(asin, data, productCacheTtlSeconds())
    },

    async cacheFailure(
      asin: string,
      data: CreatorsApiItemsResponse
    ): Promise<void> {
      await deps.cache.put(asin, data, FAILURE_CACHE_TTL_SECONDS)
    },

    async notifyFailure(
      asin: string,
      message: string,
      url: string
    ): Promise<void> {
      const key = noticeKeyFor(asin, message)
      if (await deps.kv.get(key)) return
      await deps.logger.logError(message, url)
      await deps.kv.put(key, "1", { expirationTtl: NOTICE_INTERVAL_SECONDS })
    }
  }
}

/**
 * Cloudflare KVキャッシュアダプターを作成
 * @param kv - Cloudflare KVネームスペース
 * @returns キャッシュアダプター実装
 */
export const createKVCacheAdapter = (kv: KVNamespace): CacheAdapter => {
  return {
    async get(key: string): Promise<CreatorsApiItemsResponse | null> {
      return await kv.get(key, "json")
    },

    async put(
      key: string,
      data: CreatorsApiItemsResponse,
      ttl = 86400
    ): Promise<void> {
      await kv.put(key, JSON.stringify(data), {
        expirationTtl: ttl
      })
    }
  }
}

/**
 * Slackロガーアダプターを作成
 * @param webhookUrl - Slack Webhook URL。空文字の場合は通知しない
 * @returns ロガーアダプター実装
 */
export const createSlackLoggerAdapter = (webhookUrl: string): LoggerAdapter => {
  return {
    async logError(message: string, url: string): Promise<void> {
      if (!webhookUrl) return

      // 循環依存を回避するために動的インポート
      const { postLogToSlack } = await import("../services/postLogToSlack")
      await postLogToSlack(`Amazon API Error: ${url}\n${message}`, webhookUrl)
    }
  }
}
