const ACTIVATION_RATIO = 0.3

/**
 * ビューポート上端から30%の位置を通過した最後の見出しを現在の見出しとして通知する。
 * 先頭の見出しより上にいる間は空文字を通知する。
 */
export const watchActiveHeading = (
  ids: string[],
  onChange: (id: string) => void
): (() => void) => {
  const elements = ids
    .map((id) => document.getElementById(id))
    .filter((el): el is HTMLElement => el !== null)
  let current: string | undefined
  let frame = 0

  const update = () => {
    frame = 0
    const line = window.innerHeight * ACTIVATION_RATIO
    let next = ""
    for (const el of elements) {
      if (el.getBoundingClientRect().top > line) break
      next = el.id
    }
    if (next !== current) {
      current = next
      onChange(next)
    }
  }
  const schedule = () => {
    if (frame === 0) frame = requestAnimationFrame(update)
  }

  update()
  window.addEventListener("scroll", schedule, { passive: true })
  window.addEventListener("resize", schedule)
  return () => {
    window.removeEventListener("scroll", schedule)
    window.removeEventListener("resize", schedule)
    if (frame !== 0) cancelAnimationFrame(frame)
  }
}
