import { tracing } from "cloudflare:workers"

/**
 * 独自スパンを張る。Workers ランタイムの自動計測（fetch / kv_get / kv_put）は、
 * コールバック内で発生したものがこのスパンの子になる。
 * 属性は Cloudflare の外へエクスポートされうるため、認証情報・トークン・応答本文を入れない
 */
export const withSpan = <T>(
  name: string,
  callback: (span: Span) => Promise<T>
): Promise<T> => tracing.enterSpan(name, callback)

/**
 * スパンを失敗として記録する。
 * setStatus はダッシュボードで検索できないため、error.type 属性にも残す。
 * エラーメッセージは既存の console.warn / console.error が同じトレースのログに残すため、ここでは持たない
 * @param span - 対象のスパン
 * @param type - 集計に使える種類数の少ない値（HTTP ステータス、エラー名、API のエラーコード）
 */
export const markSpanError = (span: Span, type: string): void => {
  span.setAttribute("error.type", type).setStatus({ code: "error" })
}

export const errorTypeOf = (error: unknown): string =>
  error instanceof Error ? error.name : "unknown"
