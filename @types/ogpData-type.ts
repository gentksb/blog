export interface ProductPrice {
  amount: number
  currency: string
}

export interface OgpData {
  ogpTitle?: string
  ogpImageUrl?: string
  ogpDescription?: string
  ogpSiteName?: string
  productPrice?: ProductPrice
  pageurl?: string
  ok: boolean
  error?: string
  /** 配信元がHTTPエラーを返した場合のステータス。タイムアウトや接続失敗では入らない */
  status?: number
  /** 配信元の Retry-After（秒）。失敗時の再取得間隔の判定に使う */
  retryAfterSeconds?: number
  /** 失敗キャッシュ: 同じ原因での連続失敗回数 */
  failCount?: number
  /** 失敗キャッシュ: 連続失敗が始まった時刻（UNIXミリ秒） */
  firstFailedAt?: number
  /** 失敗キャッシュ: これより前は再取得しない（UNIXミリ秒） */
  retryAt?: number
  /** 失敗キャッシュ: 長期停止の通知を送ったか */
  longTermNotified?: boolean
}
