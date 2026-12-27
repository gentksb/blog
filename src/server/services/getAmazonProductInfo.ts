import { errorTypeOf, markSpanError, withSpan } from "./tracing"

/** Creators API のレスポンス型（実レスポンスから定義） */
export interface CreatorsApiItemsResponse {
  errors?: Array<{
    code: string
    message: string
  }>
  itemsResult: {
    items: CreatorsApiItem[]
  }
}

export interface CreatorsApiItem {
  asin: string
  detailPageURL: string
  images?: {
    primary?: {
      small?: CreatorsApiImage
      medium?: CreatorsApiImage
      large?: CreatorsApiImage
    }
    variants?: {
      small?: CreatorsApiImage
      medium?: CreatorsApiImage
      large?: CreatorsApiImage
    }
  }
  itemInfo?: {
    title?: {
      displayValue: string
      label: string
      locale: string
    }
    features?: {
      displayValues: string[]
      label: string
      locale: string
    }
    byLineInfo?: {
      brand?: { displayValue: string; label: string; locale: string }
      manufacturer?: { displayValue: string; label: string; locale: string }
      contributors?: Array<{
        name: string
        role: string
        roleType: string
        locale: string
      }>
    }
    classifications?: Record<string, unknown>
    contentInfo?: Record<string, unknown>
    productInfo?: Record<string, unknown>
    technicalInfo?: Record<string, unknown>
  }
  offersV2?: {
    listings?: Array<{
      isBuyBoxWinner?: boolean
      loyaltyPoints?: { points: number }
      price?: {
        money?: {
          amount: number
          currency: string
          displayAmount: string
        }
        savings?: {
          money?: { displayAmount: string }
          percentage?: number
        }
      }
    }>
  }
  parentASIN?: string
}

export interface CreatorsApiImage {
  height: number
  url: string
  width: number
}

export interface CreatorsApiConfig {
  credentialId: string
  credentialSecret: string
  credentialVersion: string
  partnerTag: string
  marketplace: string
  kv: KVNamespace
}

/** Credential Version がリージョンを兼ねるため、トークンエンドポイントはバージョンから引く */
const TOKEN_ENDPOINTS: Record<string, string> = {
  "3.1": "https://api.amazon.com/auth/o2/token",
  "3.2": "https://api.amazon.co.uk/auth/o2/token",
  "3.3": "https://api.amazon.co.jp/auth/o2/token"
}
const TOKEN_SCOPE = "creatorsapi::default"
const API_BASE_URL = "https://creatorsapi.amazon/catalog/v1"
const TOKEN_CACHE_TTL_SECONDS = 3300
const MAX_RETRIES = 2
const BACKOFF_BASE_MS = 1000

interface TokenCache {
  accessToken: string
  expiresAt: number
}

const getTokenEndpoint = (credentialVersion: string): string => {
  const endpoint = TOKEN_ENDPOINTS[credentialVersion]
  if (!endpoint) {
    throw new Error(
      `Unsupported credential version: ${credentialVersion} (supported: ${Object.keys(TOKEN_ENDPOINTS).join(", ")})`
    )
  }
  return endpoint
}

/** 認証情報の世代が変わるとトークンも無効になるため、キャッシュキーをバージョンで分ける */
const getTokenCacheKey = (credentialVersion: string) =>
  `_creators_api_oauth_token_v${credentialVersion}`

const getCachedToken = async (
  kv: KVNamespace,
  cacheKey: string
): Promise<string | null> => {
  const cached = await kv.get<TokenCache>(cacheKey, "json")
  if (!cached) return null
  if (cached.expiresAt <= Date.now()) return null
  return cached.accessToken
}

const fetchAccessToken = async (
  tokenEndpoint: string,
  credentialId: string,
  credentialSecret: string
): Promise<{ accessToken: string; expiresIn: number }> => {
  const response = await fetch(tokenEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      grant_type: "client_credentials",
      client_id: credentialId,
      client_secret: credentialSecret,
      scope: TOKEN_SCOPE
    })
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(
      `Failed to fetch access token: ${response.status} ${errorText}`
    )
  }

  const data = await response.json<{
    access_token: string
    expires_in: number
  }>()
  return { accessToken: data.access_token, expiresIn: data.expires_in }
}

const getAccessToken = async (
  kv: KVNamespace,
  credentialId: string,
  credentialSecret: string,
  credentialVersion: string,
  span: Span
): Promise<string> => {
  const cacheKey = getTokenCacheKey(credentialVersion)
  const cached = await getCachedToken(kv, cacheKey)
  span.setAttribute("amazon.token.cache_result", cached ? "hit" : "miss")
  if (cached) return cached

  const { accessToken, expiresIn } = await fetchAccessToken(
    getTokenEndpoint(credentialVersion),
    credentialId,
    credentialSecret
  )

  const expiresAt = Date.now() + expiresIn * 1000 - 300_000
  await kv.put(cacheKey, JSON.stringify({ accessToken, expiresAt }), {
    expirationTtl: TOKEN_CACHE_TTL_SECONDS
  })

  return accessToken
}

/**
 * Creators API は商品を返せない場合も HTTP 200 で errors[] や空の items を返すため、
 * レスポンス本文から失敗を判定する
 * @param response - getItems のレスポンス
 * @returns 失敗理由の文字列、成功時は null
 */
export const describeItemsResponseError = (
  response: CreatorsApiItemsResponse
): string | null => {
  if (response.errors?.length) {
    return response.errors.map((e) => `${e.code}: ${e.message}`).join(", ")
  }
  if (!response.itemsResult?.items?.length) {
    return "Creators API returned no items"
  }
  return null
}

/**
 * 再試行しても 429 が解消しなかったことを示すエラー。
 * 秒間上限による一時的な失敗で、キャッシュされないため次の閲覧で取得し直される。
 * 呼び出し側が Slack 通知の要否を判断できるよう他の失敗と区別する
 */
export class CreatorsApiThrottleError extends Error {
  override name = "CreatorsApiThrottleError"
}

/** トークンが期限前に無効化されたことを示すエラー。取り直せば回復し得る */
class CreatorsApiUnauthorizedError extends Error {
  override name = "CreatorsApiUnauthorizedError"
}

const isRetryableStatus = (status: number): boolean =>
  status === 429 || status >= 500

/**
 * 秒間上限の同じ集計枠へ再送しないよう最低 1 秒空け、
 * 同時に 429 を受けた Server Island 同士が再衝突しないよう固定間隔にはせず散らす
 */
const backoffDelayMs = (retry: number): number =>
  BACKOFF_BASE_MS + Math.round(Math.random() * BACKOFF_BASE_MS * 2 ** retry)

const fetchItemsWithBackoff = async (
  asin: string,
  init: RequestInit,
  span: Span
): Promise<Response> => {
  for (let retry = 0; ; retry++) {
    const response = await fetch(`${API_BASE_URL}/getItems`, init)
    span.setAttributes({
      "amazon.retry_count": retry,
      "http.response.status_code": response.status
    })
    if (response.ok) {
      if (retry > 0) {
        console.info(
          `Creators API recovered for ASIN ${asin} after ${retry} retries`
        )
      }
      return response
    }

    const errorText = await response.text()
    if (!isRetryableStatus(response.status) || retry === MAX_RETRIES) {
      const message = `Creators API error: ${response.status} ${errorText} (retries: ${retry})`
      if (response.status === 429) throw new CreatorsApiThrottleError(message)
      if (response.status === 401) {
        throw new CreatorsApiUnauthorizedError(message)
      }
      throw new Error(message)
    }

    const delayMs = backoffDelayMs(retry)
    console.warn(
      `Creators API ${response.status} for ASIN ${asin}, retry ${retry + 1}/${MAX_RETRIES} in ${delayMs}ms: ${errorText}`
    )
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  }
}

const requestProductInfo = async (
  asin: string,
  config: CreatorsApiConfig,
  span: Span
): Promise<CreatorsApiItemsResponse> => {
  const requestBody = {
    itemIds: [asin],
    itemIdType: "ASIN",
    resources: [
      "images.primary.medium",
      "images.primary.large",
      "itemInfo.byLineInfo",
      "itemInfo.features",
      "itemInfo.title",
      "offersV2.listings.price",
      "offersV2.listings.isBuyBoxWinner",
      "offersV2.listings.loyaltyPoints"
    ],
    condition: "New",
    marketplace: config.marketplace,
    partnerTag: config.partnerTag
  }

  const requestItems = async (): Promise<Response> => {
    const token = await getAccessToken(
      config.kv,
      config.credentialId,
      config.credentialSecret,
      config.credentialVersion,
      span
    )
    return fetchItemsWithBackoff(
      asin,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "x-marketplace": config.marketplace
        },
        body: JSON.stringify(requestBody)
      },
      span
    )
  }

  let response: Response
  try {
    response = await requestItems()
  } catch (error) {
    if (!(error instanceof CreatorsApiUnauthorizedError)) throw error
    span.setAttribute("amazon.token.rejected", true)
    await config.kv.delete(getTokenCacheKey(config.credentialVersion))
    response = await requestItems()
  }

  const responseBody = await response.json<CreatorsApiItemsResponse>()

  if (responseBody.errors?.length) {
    console.warn(
      `Creators API returned errors for ASIN ${asin}:`,
      JSON.stringify(responseBody.errors)
    )
  }

  return responseBody
}

export const getAmazonProductInfo = (
  asin: string,
  config: CreatorsApiConfig
): Promise<CreatorsApiItemsResponse> =>
  withSpan("amazon.get_product", async (span) => {
    span.setAttribute("amazon.asin", asin)
    try {
      const response = await requestProductInfo(asin, config, span)
      // HTTP 200 で返る失敗は、自動計測の fetch スパンでは成功と区別できない
      if (describeItemsResponseError(response)) {
        markSpanError(span, response.errors?.[0]?.code ?? "NoItems")
      }
      return response
    } catch (error) {
      markSpanError(span, errorTypeOf(error))
      throw error
    }
  })
