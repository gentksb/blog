const CHARS_PER_MINUTE = 500

export const readingMinutes = (body: string): number => {
  const text = body
    .replace(/^---[\s\S]*?---/, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[\s#*>:_`|-]/g, "")
  return Math.max(1, Math.round(text.length / CHARS_PER_MINUTE))
}
