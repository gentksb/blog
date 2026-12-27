import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { getOgpMetaData } from "../../src/server/services/getOgpMetaData"
import {
  normalLinkDataExpectedResponse,
  normalLinkOgpHtml,
  normalLinkUrl
} from "../fixtures/testData"

// getOgpMetaData は内部でグローバル fetch を直接呼び出すため、テストでは fetch をスタブして
// 制御された HTML を返す。これにより本番ドメイン (blog.gensobunya.net) への実ネットワーク
// アクセスを排除し、Cloudflare の bot 対策やサイト内容の変化に左右されない安定したテストにする。
// 検証対象は HTMLRewriter による OGP タグの抽出ロジックそのものである。

// getOgpMetaData は第2引数 (_env) を使わないため、空オブジェクトで足りる
const env = {} as Env
const encodedUrl = encodeURIComponent(normalLinkUrl)

/**
 * fetch をスタブして任意の HTML / ステータスを返すヘルパー
 */
const stubFetch = (body: string, init?: ResponseInit) => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(body, {
      status: 200,
      headers: { "content-type": "text/html" },
      ...init
    })
  )
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

beforeEach(() => {
  vi.restoreAllMocks()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("getOgpMetaData", () => {
  test("URI エンコードされた URL をデコードして OGP データを取得する", async () => {
    const fetchMock = stubFetch(normalLinkOgpHtml)

    const res = await getOgpMetaData(encodedUrl, env)

    // デコード済みの URL で、タイムアウト用の signal 付きで fetch されること
    expect(fetchMock).toHaveBeenCalledWith(
      normalLinkUrl,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    // UA 無しを弾く配信元があるため、リクエストには User-Agent を付与する
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(headers["User-Agent"]).toBeTruthy()
    // toStrictEqual なので、構造化データの無いページで productPrice が生えないことも兼ねる
    expect(res).toStrictEqual(normalLinkDataExpectedResponse)
  })

  test("og タグが無い場合は title / meta[name=description] にフォールバックする", async () => {
    stubFetch(`<!DOCTYPE html>
<html>
<head>
  <title>タイトルタグの値</title>
  <meta name="description" content="meta description の値">
</head>
<body></body>
</html>`)

    const res = await getOgpMetaData(normalLinkUrl, env)

    expect(res.ok).toBe(true)
    expect(res.ogpTitle).toBe("タイトルタグの値")
    expect(res.ogpDescription).toBe("meta description の値")
  })

  test("og タグが title / description を meta[name] より優先して上書きする", async () => {
    // meta[name=description] と og:description の両方が存在する場合、og が優先される
    stubFetch(`<!DOCTYPE html>
<html>
<head>
  <title>title タグ</title>
  <meta property="og:title" content="og title">
  <meta property="og:description" content="og description">
  <meta name="description" content="name description">
</head>
<body><svg><title>アイコン</title></svg></body>
</html>`)

    const res = await getOgpMetaData(normalLinkUrl, env)

    expect(res.ogpTitle).toBe("og title")
    expect(res.ogpDescription).toBe("og description")
  })

  test("文字参照を1回だけ復号し、範囲外の数値参照は原文のまま残す", async () => {
    stubFetch(`<head>
  <title>A &amp;amp; B &#39;x&#x27; &#99999999999;</title>
  <meta property="og:description" content="&quot;説明&quot;">
  <meta property="og:site_name" content="R&amp;D">
  <meta property="og:image" content="https://example.com/a?x=1&amp;y=2&copy=3">
</head>`)

    const res = await getOgpMetaData(normalLinkUrl, env)

    expect(res.ogpTitle).toBe("A &amp; B 'x' &#99999999999;")
    expect(res.ogpDescription).toBe('"説明"')
    expect(res.ogpSiteName).toBe("R&D")
    expect(res.ogpImageUrl).toBe("https://example.com/a?x=1&y=2&copy=3")
  })

  test.each([
    ["/img/a.jpg", "https://example.com/img/a.jpg"],
    ["//cdn.example.com/a.jpg", "https://cdn.example.com/a.jpg"],
    // 空文字をページ自身のURLにすると壊れた画像が表示される
    ["", ""],
    ["http://", "http://"]
  ])("og:image %j は %j になる", async (content, expected) => {
    stubFetch(`<meta property="og:image" content="${content}">`)

    const res = await getOgpMetaData("https://example.com/post/", env)

    expect(res.ok).toBe(true)
    expect(res.ogpImageUrl).toBe(expected)
  })

  // status はネガティブキャッシュの TTL 判定に使われる
  test("HTTP エラーはステータス付きのエラーレスポンスを返す", async () => {
    stubFetch("error body", { status: 404 })

    const res = await getOgpMetaData(normalLinkUrl, env)

    expect(res.ok).toBe(false)
    expect(res.status).toBe(404)
  })

  test("Retry-After を秒数で返す", async () => {
    stubFetch("maintenance", {
      status: 503,
      headers: { "retry-after": "3600" }
    })

    const res = await getOgpMetaData(normalLinkUrl, env)

    expect(res.status).toBe(503)
    expect(res.retryAfterSeconds).toBe(3600)
  })

  test("JSON-LD が無い場合は OGP 価格メタタグにフォールバックする", async () => {
    stubFetch(`<!DOCTYPE html>
<html>
<head>
  <title>商品ページ</title>
  <meta property="og:price:amount" content="1980">
  <meta property="og:price:currency" content="JPY">
</head>
<body></body>
</html>`)

    const res = await getOgpMetaData(normalLinkUrl, env)

    expect(res.productPrice).toEqual({ amount: 1980, currency: "JPY" })
  })

  // JSON-LD 側が採用されることは、script[type=ld+json] の抽出が動いていることも示す
  test("JSON-LD の価格が価格メタタグより優先される", async () => {
    stubFetch(`<!DOCTYPE html>
<html>
<head>
  <meta property="product:price:amount" content="9999">
  <meta property="product:price:currency" content="JPY">
  <script type="application/ld+json">{ "@type": "BreadcrumbList" }</script>
  <script type="application/ld+json">
  {
    "@type": "Product",
    "offers": { "@type": "Offer", "price": "12800", "priceCurrency": "JPY" }
  }
  </script>
</head>
<body></body>
</html>`)

    const res = await getOgpMetaData(normalLinkUrl, env)

    expect(res.productPrice).toEqual({ amount: 12800, currency: "JPY" })
  })

  test("壊れた JSON-LD があっても他の OGP データは取得できる", async () => {
    stubFetch(`<!DOCTYPE html>
<html>
<head>
  <meta property="og:title" content="og title">
  <script type="application/ld+json">{"@type": "Product", broken</script>
</head>
<body></body>
</html>`)

    const res = await getOgpMetaData(normalLinkUrl, env)

    expect(res.ok).toBe(true)
    expect(res.ogpTitle).toBe("og title")
    expect(res.productPrice).toBeUndefined()
  })

  test("fetch が例外を投げた場合はエラーレスポンスを返す", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("network down"))
    vi.stubGlobal("fetch", fetchMock)

    const res = await getOgpMetaData(normalLinkUrl, env)

    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/^network down \(\d+ms\)$/)
  })
})
