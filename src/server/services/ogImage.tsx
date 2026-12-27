import { env } from "cloudflare:workers"
import { ImageResponse, type FontWeight } from "@cf-wasm/og/workerd"
import { errorTypeOf, markSpanError, withSpan } from "./tracing"

function arrayBufferToBase64(bytes: Uint8Array): string {
  const chunkSize = 8192
  let binary = ""
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function detectImageFormat(uint8Array: Uint8Array): string {
  // PNG: 89 50 4E 47
  if (
    uint8Array[0] === 0x89 &&
    uint8Array[1] === 0x50 &&
    uint8Array[2] === 0x4e &&
    uint8Array[3] === 0x47
  ) {
    return "image/png"
  }

  // JPEG: FF D8 FF
  if (
    uint8Array[0] === 0xff &&
    uint8Array[1] === 0xd8 &&
    uint8Array[2] === 0xff
  ) {
    return "image/jpeg"
  }

  // WebP: RIFF ... WEBP
  if (
    uint8Array[0] === 0x52 &&
    uint8Array[1] === 0x49 &&
    uint8Array[2] === 0x46 &&
    uint8Array[3] === 0x46
  ) {
    if (
      uint8Array[8] === 0x57 &&
      uint8Array[9] === 0x45 &&
      uint8Array[10] === 0x42 &&
      uint8Array[11] === 0x50
    ) {
      return "image/webp"
    }
  }

  // GIF: GIF8
  if (
    uint8Array[0] === 0x47 &&
    uint8Array[1] === 0x49 &&
    uint8Array[2] === 0x46 &&
    uint8Array[3] === 0x38
  ) {
    return "image/gif"
  }

  return "image/png" // デフォルトをPNGに変更（ImageResponseでより安全）
}

async function fetchImageAssetAsBase64(imageUrl: string): Promise<string> {
  const response = await env.ASSETS.fetch(imageUrl)
  if (!response.ok) {
    throw new Error(
      `Image fetch failed: ${response.status} ${response.statusText}`
    )
  }

  const arrayBuffer = await response.arrayBuffer()
  const declaredContentType = response.headers.get("content-type")

  // メモリ使用量チェック（Workers 上限対策）
  if (arrayBuffer.byteLength > 5 * 1024 * 1024) {
    throw new Error(
      `Image too large: ${arrayBuffer.byteLength} bytes for ${imageUrl} (max 5MB)`
    )
  }

  const uint8Array = new Uint8Array(arrayBuffer)
  const detectedContentType = detectImageFormat(uint8Array)

  // Content-Typeが宣言されているものと異なる場合は警告
  if (declaredContentType && declaredContentType !== detectedContentType) {
    console.warn(
      `Content-Type mismatch for ${imageUrl}: declared=${declaredContentType}, detected=${detectedContentType}`
    )
  }

  const base64String = arrayBufferToBase64(uint8Array)
  return `data:${detectedContentType};base64,${base64String}`
}

const FONT_FETCH_TIMEOUT_MS = 5000

const fontDataCache = new Map<string, Promise<ArrayBuffer>>()

function loadFontData(cssUrl: string): Promise<ArrayBuffer> {
  const cached = fontDataCache.get(cssUrl)
  if (cached) return cached

  const loading = (async () => {
    const cssResponse = await fetch(cssUrl, {
      signal: AbortSignal.timeout(FONT_FETCH_TIMEOUT_MS)
    })
    if (!cssResponse.ok) {
      throw new Error(
        `Font CSS fetch failed: ${cssResponse.status} ${cssResponse.statusText}`
      )
    }

    const css = await cssResponse.text()
    const resource = css.match(
      /src: url\((.+?)\) format\('(opentype|truetype|woff2)'\)/
    )
    if (!resource) {
      console.error("Font resource not found in CSS:", css.substring(0, 500))
      throw new Error("Font resource URL not found in CSS")
    }

    const fontResponse = await fetch(resource[1], {
      signal: AbortSignal.timeout(FONT_FETCH_TIMEOUT_MS)
    })
    if (!fontResponse.ok) {
      throw new Error(
        `Font data fetch failed: ${fontResponse.status} ${fontResponse.statusText}`
      )
    }

    return await fontResponse.arrayBuffer()
  })()

  // 失敗した Promise を残すと isolate が生きている間ずっと同じエラーを返すため保持しない
  loading.catch(() => fontDataCache.delete(cssUrl))
  fontDataCache.set(cssUrl, loading)
  return loading
}

async function fetchFontData(title: string) {
  const weight = 600 as const
  const fontName = "Noto Sans JP"
  const subsetNotoSansJPUrl = `https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@${weight}&display=swap&text=${encodeURIComponent(`${title}幻想サイクル`)}`

  return { fontData: await loadFontData(subsetNotoSansJPUrl), fontName, weight }
}

async function createImageResponse(
  title: string,
  coverBase64: string,
  logoBase64: string,
  fontData: ArrayBuffer,
  fontName: string,
  weight: FontWeight
): Promise<Response> {
  const imageResponse = await ImageResponse.async(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "100%"
      }}
    >
      <div style={{ display: "flex", width: "100%", height: "100%" }}>
        <img
          src={coverBase64}
          alt=""
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
          width={1200}
          height={630}
        />
      </div>
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          backgroundColor: "rgba(0,0,0,0.7)",
          width: "100%",
          height: "100%"
        }}
      />
      <div
        style={{
          position: "absolute",
          display: "flex",
          height: "100%",
          width: "100%"
        }}
      >
        <div
          style={{
            display: "flex",
            width: "100%",
            padding: "0 4rem",
            margin: "auto 0",
            color: "white",
            fontSize: "72px",
            lineHeight: "72px",
            textAlign: "center",
            // satori 0.65 の pretty は最終行が1単語のときしか組み直さず、日本語の2〜4文字だけの最終行が残る。
            // wordBreak: keep-all は単語単位で折り返すが、読点が行頭に来るため使わない
            textWrap: "balance",
            fontFamily: fontName
          }}
        >
          {title}
        </div>
      </div>
      <div
        style={{
          display: "flex",
          color: "#d1d5db",
          fontSize: "24px",
          justifyContent: "flex-end",
          position: "absolute",
          bottom: 0,
          right: 0,
          fontFamily: fontName
        }}
      >
        <img src={logoBase64} alt="" style={{ height: "2rem" }} />
        幻想サイクル
      </div>
    </div>,
    {
      width: 1200,
      height: 630,
      fonts: [
        {
          name: fontName,
          data: fontData,
          weight: weight,
          style: "normal"
        }
      ]
    }
  )

  return imageResponse
}

async function createFallbackResponse(coverSrc: string) {
  const imageResponse = await fetch(coverSrc)

  if (!imageResponse.ok) {
    return null
  }

  return new Response(imageResponse.body, {
    headers: {
      "Content-Type": imageResponse.headers.get("Content-Type") || "image/jpg"
    }
  })
}

const generateOgImage = async (
  title: string,
  coverSrc: string,
  currentHost: string | undefined,
  span: Span
): Promise<{ response: Response; fallback: boolean }> => {
  try {
    // 並行してフォントデータ、カバー画像、ロゴ画像を取得
    const [fontResult, coverBase64, logoBase64] = await Promise.all([
      fetchFontData(title),
      fetchImageAssetAsBase64(coverSrc),
      fetchImageAssetAsBase64(
        currentHost
          ? `${currentHost}/image/logo.png`
          : "https://blog.gensobunya.net/image/logo.png"
      )
    ])

    const { fontData, fontName, weight } = fontResult

    return {
      response: await createImageResponse(
        title,
        coverBase64,
        logoBase64,
        fontData,
        fontName,
        weight
      ),
      fallback: false
    }
  } catch (error) {
    markSpanError(span, errorTypeOf(error))
    console.error("OG Image generation failed:", {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      title,
      coverSrc
    })

    try {
      const fallbackResponse = await createFallbackResponse(coverSrc)
      if (fallbackResponse) {
        return { response: fallbackResponse, fallback: true }
      }
    } catch (fallbackError) {
      console.error("Fallback also failed:", fallbackError)
    }

    throw error
  }
}

export const ogImage = (
  title: string,
  coverSrc: string,
  currentHost?: string
): Promise<{ response: Response; fallback: boolean }> =>
  withSpan("og_image.generate", async (span) => {
    const result = await generateOgImage(title, coverSrc, currentHost, span)
    span.setAttribute("og_image.fallback", result.fallback)
    return result
  })
