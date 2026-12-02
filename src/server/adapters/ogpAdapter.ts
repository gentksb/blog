/**
 * OGP アダプター層
 * 依存性注入を通じて外部依存を処理
 */

import type { OgpData } from "@type/ogpData-type"
import {
  type FailurePlan,
  type FailureRecord,
  planFailure
} from "../domain/ogpFailurePolicy"
import { getOgpMetaData } from "../services/getOgpMetaData"

/**
 * OGP API用の設定インターフェース
 */
export interface OgpConfig {
  slackWebhookUrl: string
}

/**
 * OGPデータを保存するためのキャッシュインターフェース
 */
export interface OgpCacheAdapter {
  get: (key: string) => Promise<OgpData | string | null>
  put: (key: string, data: OgpData | string, ttl?: number) => Promise<void>
}

/**
 * エラー報告用のロガーインターフェース
 */
export interface OgpLoggerAdapter {
  logError: (message: string, url: string) => Promise<void>
}

/**
 * OGPメタデータを取得するためのフェッチャーインターフェース
 */
export interface OgpFetcherAdapter {
  fetchOgpData: (url: string, env: Env) => Promise<OgpData>
}

/**
 * 全ての外部依存をカプセル化するOGPサービスアダプター
 */
export interface OgpAdapter {
  getOgpData: (url: string, env: Env) => Promise<OgpData>
  getCached: (url: string) => Promise<OgpData | string | null>
  cacheResult: (url: string, data: OgpData) => Promise<void>
  cacheFailure: (
    url: string,
    data: OgpData,
    previous?: FailureRecord,
    now?: number
  ) => Promise<FailurePlan>
  logError: (message: string, url: string) => Promise<void>
}

/**
 * 注入された依存関係を持つOGPアダプターを作成
 * @param deps - キャッシュ、設定、ロガー、フェッチャーを含む依存関係
 * @returns OGPアダプターインスタンス
 */
export const createOgpAdapter = (deps: {
  cache: OgpCacheAdapter
  config: OgpConfig
  logger: OgpLoggerAdapter
  fetcher: OgpFetcherAdapter
}): OgpAdapter => {
  return {
    async getOgpData(url: string, env: Env): Promise<OgpData> {
      return await deps.fetcher.fetchOgpData(url, env)
    },

    async getCached(url: string): Promise<OgpData | string | null> {
      return await deps.cache.get(url)
    },

    async cacheResult(url: string, data: OgpData): Promise<void> {
      await deps.cache.put(url, data, 60 * 60 * 24 * 7) // 1週間TTL
    },

    async cacheFailure(
      url: string,
      data: OgpData,
      previous?: FailureRecord,
      now = Date.now()
    ): Promise<FailurePlan> {
      // 失敗もキャッシュして、リンク先が落ちている間の再取得と通知を原因別に抑える
      const plan = planFailure(
        previous,
        { status: data.status, retryAfterSeconds: data.retryAfterSeconds },
        now
      )
      const { retryAfterSeconds: _retryAfter, ...rest } = data
      await deps.cache.put(url, { ...rest, ...plan.record }, plan.kvTtlSeconds)
      return plan
    },

    async logError(message: string, url: string): Promise<void> {
      await deps.logger.logError(message, url)
    }
  }
}

/**
 * Cloudflare KVキャッシュアダプターを作成（OGP用）
 * @param kv - Cloudflare KVネームスペース
 * @returns キャッシュアダプター実装
 */
export const createOgpKVCacheAdapter = (kv: KVNamespace): OgpCacheAdapter => {
  return {
    async get(key: string): Promise<OgpData | string | null> {
      // まずJSON形式で取得を試す。JSON化前の生文字列で保存された旧データに対しては
      // kv.get(key, "json") が SyntaxError を投げるため、テキスト形式へ落とす
      try {
        const jsonData = (await kv.get(key, "json")) as OgpData | null
        if (jsonData) {
          return jsonData
        }
      } catch {
        // JSONとして解釈できない旧データ。下のテキスト取得で読み直す
      }

      // 次にテキスト形式で取得を試す（既存データとの互換性のため）
      return await kv.get(key)
    },

    async put(
      key: string,
      data: OgpData | string,
      ttl = 60 * 60 * 24 * 7
    ): Promise<void> {
      const dataString = typeof data === "string" ? data : JSON.stringify(data)
      await kv.put(key, dataString, {
        expirationTtl: ttl
      })
    }
  }
}

/**
 * Slackロガーアダプターを作成（OGP用）
 * @param webhookUrl - Slack Webhook URL。空文字の場合は通知しない
 * @returns ロガーアダプター実装
 */
export const createOgpSlackLoggerAdapter = (
  webhookUrl: string
): OgpLoggerAdapter => {
  return {
    async logError(message: string, url: string): Promise<void> {
      if (!webhookUrl) return

      // 循環依存を回避するために動的インポート
      const { postLogToSlack } = await import("../services/postLogToSlack")
      await postLogToSlack(`OGP API Error: ${url}\n${message}`, webhookUrl)
    }
  }
}

/**
 * OGPメタデータフェッチャーアダプターを作成
 * @returns フェッチャーアダプター実装
 */
export const createOgpFetcherAdapter = (): OgpFetcherAdapter => {
  return {
    async fetchOgpData(url: string, env: Env): Promise<OgpData> {
      return await getOgpMetaData(url, env)
    }
  }
}
