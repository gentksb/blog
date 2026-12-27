import { tracing } from "cloudflare:workers"
import { vi } from "vitest"

export interface RecordedSpan {
  name: string
  attributes: Record<string, unknown>
  status?: string
}

/** tracing.enterSpan を差し替え、張られたスパンの名前・属性・ステータスを開始順に記録する */
export const recordSpans = (): RecordedSpan[] => {
  const spans: RecordedSpan[] = []
  vi.spyOn(tracing, "enterSpan").mockImplementation(((
    name: string,
    callback: (span: Span) => unknown
  ) => {
    const recorded: RecordedSpan = { name, attributes: {} }
    spans.push(recorded)
    const span = {
      setAttribute(key: string, value: unknown) {
        if (value !== undefined) recorded.attributes[key] = value
        return span
      },
      setAttributes(attributes: Record<string, unknown>) {
        for (const [key, value] of Object.entries(attributes)) {
          span.setAttribute(key, value)
        }
        return span
      },
      setStatus({ code }: { code: string }) {
        recorded.status = code
        return span
      }
    }
    return callback(span as unknown as Span)
  }) as typeof tracing.enterSpan)
  return spans
}
