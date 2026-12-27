import { sanitizeUrl } from "@braintree/sanitize-url"
import type { OgpData } from "@type/ogpData-type"
import { decodeHtmlEntities } from "../../lib/decodeHtmlEntities"
import { parseRetryAfter } from "../domain/ogpFailurePolicy"
import {
  buildProductPrice,
  extractPriceFromJsonLd
} from "../domain/productPrice"
import { errorTypeOf, markSpanError, withSpan } from "./tracing"

export const getOgpMetaData = async (queryUrl: string, _env: Env) => {
  const decodedUrl = decodeURIComponent(queryUrl)
  const safeUrl = sanitizeUrl(decodedUrl)

  const responseBody = await withSpan("ogp.fetch", (span) =>
    parseOgpTags(safeUrl, span)
  )

  return responseBody
}

const FETCH_TIMEOUT_MS = 5000

// Workers の fetch は Host 以外のリクエストヘッダを送らない。UA 無しのリクエストを
// 弾く配信元（Shopify / BASE / Drupal 等）が 403 / 429 を返すため明示的に付与する。
// 自称 bot の UA だと Strava が 403 になるため Chromium UA を送る（ローカル workerd での実測）。
// バージョンは Reduced UA 仕様に合わせてメジャーのみ実値、以下は 0.0.0 固定。
// 本番の 403 には Cloudflare の egress IP を見た判定も混ざるため、UA だけでは通らない先が残る
const OGP_FETCH_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
  "Accept-Language": "ja,en;q=0.8"
}

// HTMLRewriter は属性値もテキストも文字参照を復号せずに返す
const contentOf = (element: Element): string | undefined => {
  const content = element.getAttribute("content")
  return content === null ? undefined : decodeHtmlEntities(content)
}

const toAbsoluteUrl = (
  url: string | undefined,
  base: string
): string | undefined =>
  url && URL.canParse(url, base) ? new URL(url, base).href : url

const parseOgpTags = async (href: string, span: Span): Promise<OgpData> => {
  const startedAt = Date.now()
  const result: OgpData = {
    ogpTitle: undefined,
    ogpImageUrl: undefined,
    ogpDescription: undefined,
    ogpSiteName: undefined,
    pageurl: href,
    ok: false
  }

  try {
    span.setAttribute("ogp.host", new URL(href).hostname)
    // global_fetch_strictly_publicフラグにより統一されたfetchを使用
    const httpResponse = await fetch(href, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: OGP_FETCH_HEADERS
    })

    span.setAttribute("http.response.status_code", httpResponse.status)

    if (!httpResponse.ok) {
      markSpanError(span, String(httpResponse.status))
      const retryAfterSeconds = parseRetryAfter(
        httpResponse.headers.get("retry-after"),
        Date.now()
      )
      return {
        ok: false,
        status: httpResponse.status,
        ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
        error: `HTTP ${httpResponse.status} from origin (${Date.now() - startedAt}ms)`
      }
    }

    result.ok = true

    let titleBuffer = ""

    // 商品価格の構造化データ収集用バッファ
    let jsonLdBuffer = ""
    let metaPriceAmount: string | null = null
    let metaPriceCurrency: string | null = null

    const rewriter = new HTMLRewriter()
    // rewriter.onしたハンドラーの順序性は保証されているが、解析先のWEBサイトにおいてmetaタグの後にtitleタグが来る保証
    // およびog:xxxとdescriptionのmetaタグ順序は保証されないため、titleとdescriptionはデータが無い場合の書き込み、ogで上書きされることで
    // 冪等性を担保している
    rewriter.on("meta", {
      element(element) {
        switch (element.getAttribute("property")) {
          case "og:title":
            result.ogpTitle = contentOf(element)
            break
          case "og:description":
            result.ogpDescription = contentOf(element)
            break
          case "og:image":
            result.ogpImageUrl = toAbsoluteUrl(
              contentOf(element),
              httpResponse.url || href
            )
            break
          case "og:site_name":
            result.ogpSiteName = contentOf(element)
            break
          // EC サイトが出力する OGP 拡張の価格メタタグ（Shopify 等）
          case "product:price:amount":
          case "og:price:amount":
            metaPriceAmount ??= element.getAttribute("content")
            break
          case "product:price:currency":
          case "og:price:currency":
            metaPriceCurrency ??= element.getAttribute("content")
            break
          default:
            break
        }
        if (
          element.getAttribute("name") === "description" &&
          !result.ogpDescription
        ) {
          result.ogpDescription = contentOf(element)
        }
      }
    })
    // title のテキストもチャンク分割されて届くため lastInTextNode まで蓄積してから確定する
    rewriter.on("title", {
      text(text) {
        titleBuffer += text.text
        if (text.lastInTextNode) {
          if (!result.ogpTitle) {
            result.ogpTitle = decodeHtmlEntities(titleBuffer)
          }
          titleBuffer = ""
        }
      }
    })
    // JSON-LD の中身はテキストチャンクとして分割されて届くため、
    // lastInTextNode までバッファに蓄積して script 要素単位で抽出する
    rewriter.on('script[type="application/ld+json"]', {
      text(text) {
        // 価格が確定したら以降のブロックはバッファリングごと省略する
        if (result.productPrice) {
          return
        }
        jsonLdBuffer += text.text
        if (text.lastInTextNode) {
          // "Product" を含まないブロック（BreadcrumbList 等）は JSON.parse を省略
          if (jsonLdBuffer.includes("Product")) {
            const price = extractPriceFromJsonLd(jsonLdBuffer)
            if (price) {
              result.productPrice = price
            }
          }
          jsonLdBuffer = ""
        }
      }
    })

    // Streamを最後まで動かさないとハンドラーが呼ばれない。変換後の本文は使わないため、溜めずに読み捨てる
    await rewriter.transform(httpResponse).body?.pipeTo(new WritableStream())

    // JSON-LD (schema.org Product) から価格が取れなかった場合のみ価格メタタグにフォールバック
    if (!result.productPrice) {
      const metaPrice = buildProductPrice(metaPriceAmount, metaPriceCurrency)
      if (metaPrice) {
        result.productPrice = metaPrice
      }
    }

    return result
  } catch (error) {
    markSpanError(span, errorTypeOf(error))
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      error: `${message} (${Date.now() - startedAt}ms)`
    }
  }
}
