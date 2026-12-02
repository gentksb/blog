/**
 * OGP取得失敗の扱いを原因別に決めるドメインロジック
 *
 * - リンク先が消えた（404 / 410）: 記事を直すまで変わらないので長く保持し、通知は初回のみ
 * - 配信元に拒否された（その他の4xx）: 同上
 * - 配信元の一時的な状態（5xx / 408 / 429 / タイムアウト）: 連続失敗ほど再取得間隔を延ばし、
 *   通知は初回と、1日以上続いて長期停止とみなした時の各1回だけにする
 */

const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** 一時的な失敗の再取得間隔（連続失敗回数に応じて伸ばす） */
const TRANSIENT_RETRY_STEPS = [10 * MINUTE, HOUR, 6 * HOUR, DAY] as const
/** Retry-After に従う場合の上限 */
const RETRY_AFTER_MAX = DAY
/** この期間以上失敗が続いたら長期停止として通知する */
const LONG_TERM_THRESHOLD = DAY
/** 再取得時刻を過ぎても連続失敗の記録を残しておく期間（KVのTTLに上乗せする） */
const STREAK_MEMORY = 7 * DAY

export type FailureCategory = "gone" | "rejected" | "transient"

export type FailureNotice = "first" | "long-term" | null

/** KVに保存する失敗記録。OgpData の失敗レスポンスにこのフィールドを足して保存する */
export interface FailureRecord {
  status?: number
  failCount: number
  /** 連続失敗が始まった時刻（UNIXミリ秒） */
  firstFailedAt: number
  /** これより前は再取得しない（UNIXミリ秒） */
  retryAt: number
  longTermNotified?: boolean
}

export interface FailurePlan {
  record: FailureRecord
  /** KVの expirationTtl（秒） */
  kvTtlSeconds: number
  notice: FailureNotice
}

/**
 * HTTPステータスから失敗の原因を分類する
 * @param status - 配信元のHTTPステータス。タイムアウトや接続失敗では undefined
 */
export const classifyFailure = (status?: number): FailureCategory => {
  if (status === 404 || status === 410) return "gone"
  // 408 / 429 は配信元の一時的な状態なので、5xx やタイムアウトと同じ扱いにする
  if (status === 408 || status === 429) return "transient"
  if (status !== undefined && status >= 400 && status < 500) return "rejected"
  return "transient"
}

/**
 * Retry-After ヘッダーを秒数に変換する（秒数とHTTP日付の両形式）
 * @returns 解釈できない、または過去の日付なら undefined
 */
export const parseRetryAfter = (
  value: string | null | undefined,
  now: number
): number | undefined => {
  if (!value) return undefined
  const trimmed = value.trim()
  if (/^\d+$/.test(trimmed)) return Number(trimmed)
  const date = Date.parse(trimmed)
  if (Number.isNaN(date)) return undefined
  const seconds = Math.ceil((date - now) / 1000)
  return seconds > 0 ? seconds : undefined
}

const retryIntervalSeconds = (
  category: FailureCategory,
  failCount: number,
  retryAfterSeconds?: number
): number => {
  if (category === "gone") return 7 * DAY
  if (category === "rejected") return DAY
  const step =
    TRANSIENT_RETRY_STEPS[
      Math.min(failCount, TRANSIENT_RETRY_STEPS.length) - 1
    ] ?? DAY
  // 配信元が Retry-After で指定した時刻より前には取りに行かない（ただし最長1日）
  return retryAfterSeconds === undefined
    ? step
    : Math.max(step, Math.min(retryAfterSeconds, RETRY_AFTER_MAX))
}

/**
 * 今回の失敗と前回までの失敗記録から、次の再取得時刻・KVのTTL・通知の要否を決める
 * @param previous - 同じURLの前回の失敗記録。前回成功していた、または記録が無いなら undefined
 * @param current - 今回の失敗内容
 * @param now - 現在時刻（UNIXミリ秒）
 */
export const planFailure = (
  previous: FailureRecord | undefined,
  current: { status?: number; retryAfterSeconds?: number },
  now: number
): FailurePlan => {
  const category = classifyFailure(current.status)
  // 原因の種類が変わったら別の失敗として数え直す
  const continues =
    previous !== undefined && classifyFailure(previous.status) === category
  const failCount = continues ? previous.failCount + 1 : 1
  const firstFailedAt = continues ? previous.firstFailedAt : now
  const interval = retryIntervalSeconds(
    category,
    failCount,
    current.retryAfterSeconds
  )

  let notice: FailureNotice = null
  let longTermNotified = continues ? previous.longTermNotified : undefined
  if (failCount === 1) {
    notice = "first"
  } else if (
    category === "transient" &&
    !longTermNotified &&
    now - firstFailedAt >= LONG_TERM_THRESHOLD * 1000
  ) {
    notice = "long-term"
    longTermNotified = true
  }

  return {
    record: {
      status: current.status,
      failCount,
      firstFailedAt,
      retryAt: now + interval * 1000,
      ...(longTermNotified ? { longTermNotified } : {})
    },
    kvTtlSeconds: interval + STREAK_MEMORY,
    notice
  }
}

/**
 * キャッシュ済みの失敗記録を、まだ再取得せずに使うべきか判定する
 * retryAt を持たない旧形式の失敗キャッシュは、KVのTTLが切れるまでそのまま使う
 */
export const shouldReuseFailure = (
  cached: { retryAt?: number },
  now: number
): boolean => cached.retryAt === undefined || now < cached.retryAt

/**
 * 長期停止の通知に添える文言
 */
export const longTermNoticeSuffix = (record: FailureRecord, now: number) => {
  const days = Math.floor((now - record.firstFailedAt) / (DAY * 1000))
  return `${days}日以上失敗が続いているため長期停止として扱います（失敗${record.failCount}回目、復旧するまで再通知しません）`
}
