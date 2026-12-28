import satori from "satori"
import sharp from "sharp"
import { createFontLoader } from "./fonts"

const WIDTH = 1200
const HEIGHT = 630
const SITE_LABEL = "幻想サイクル"

/** カバー画像の上に重ねる、暗幕・題名・サイト名のレイヤー */
const Overlay = ({
  title,
  logoSrc,
  fontFamily
}: {
  title: string
  logoSrc: string
  fontFamily: string
}) => (
  <div
    style={{
      display: "flex",
      width: "100%",
      height: "100%",
      backgroundColor: "rgba(0,0,0,0.7)",
      fontFamily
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
        textWrap: "balance"
      }}
    >
      {title}
    </div>
    <div
      style={{
        display: "flex",
        color: "#d1d5db",
        fontSize: "24px",
        justifyContent: "flex-end",
        position: "absolute",
        bottom: 0,
        right: 0
      }}
    >
      <img src={logoSrc} alt="" style={{ height: "2rem" }} />
      {SITE_LABEL}
    </div>
  </div>
)

export async function createOgImageRenderer(
  logo: Buffer
): Promise<(title: string, cover: Buffer) => Promise<Buffer>> {
  const loadFonts = await createFontLoader()
  const logoSrc = `data:image/png;base64,${logo.toString("base64")}`

  return async (title, cover) => {
    const fonts = await loadFonts(`${title}${SITE_LABEL}`)
    const overlay = await satori(
      <Overlay
        title={title}
        logoSrc={logoSrc}
        fontFamily={fonts.map(({ name }) => `"${name}"`).join(", ")}
      />,
      { width: WIDTH, height: HEIGHT, fonts }
    )
    return sharp(cover)
      .autoOrient()
      .resize(WIDTH, HEIGHT, { fit: "cover" })
      .composite([{ input: Buffer.from(overlay) }])
      .png()
      .toBuffer()
  }
}
