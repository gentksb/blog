import { describe, expect, test } from "vitest"
import {
  classifyFailure,
  type FailureRecord,
  parseRetryAfter,
  planFailure,
  shouldReuseFailure
} from "../../src/server/domain/ogpFailurePolicy"

const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 11, 2, 0, 0, 0)

/** 503 を連続で n 回受けたときの最後の計画を返す（各回は前回の retryAt ちょうどに再取得する） */
const failRepeatedly = (n: number, status?: number) => {
  let previous: FailureRecord | undefined
  let now = NOW
  let plan = planFailure(previous, { status }, now)
  for (let i = 1; i < n; i++) {
    previous = plan.record
    now = previous.retryAt
    plan = planFailure(previous, { status }, now)
  }
  return plan
}

describe("classifyFailure", () => {
  test.each([
    { status: 404, category: "gone" },
    { status: 410, category: "gone" },
    { status: 403, category: "rejected" },
    { status: 408, category: "transient" },
    { status: 429, category: "transient" },
    { status: 503, category: "transient" },
    { status: undefined, category: "transient" }
  ])("status $status は $category", ({ status, category }) => {
    expect(classifyFailure(status)).toBe(category)
  })
})

describe("planFailure", () => {
  test("一時的な失敗は連続回数に応じて10分→1時間→6時間→1日と間隔を延ばす", () => {
    const intervals = [1, 2, 3, 4, 5].map((n) => {
      const plan = failRepeatedly(n, 503)
      const startedAt =
        n === 1 ? NOW : failRepeatedly(n - 1, 503).record.retryAt
      return (plan.record.retryAt - startedAt) / 1000
    })
    expect(intervals).toEqual([10 * MINUTE, HOUR, 6 * HOUR, DAY, DAY])
  })

  test("初回の失敗だけを通知し、1日未満の連続失敗では通知しない", () => {
    expect(failRepeatedly(1, 503).notice).toBe("first")
    expect(failRepeatedly(2, 503).notice).toBeNull()
    expect(failRepeatedly(3, 503).notice).toBeNull()
  })

  test("一時的な失敗が1日以上続いたら長期停止として1回だけ通知する", () => {
    // 10分 + 1時間 + 6時間 + 1日 経過した5回目で初めて1日を超える
    expect(failRepeatedly(4, 503).notice).toBeNull()
    const fifth = failRepeatedly(5, 503)
    expect(fifth.notice).toBe("long-term")
    expect(fifth.record.longTermNotified).toBe(true)
    expect(failRepeatedly(6, 503).notice).toBeNull()
  })

  test.each([
    { status: 404, interval: 7 * DAY },
    { status: 403, interval: DAY }
  ])(
    "status $status は $interval 秒保持し、通知は初回だけ",
    ({ status, interval }) => {
      const first = planFailure(undefined, { status }, NOW)
      expect(first.notice).toBe("first")
      expect((first.record.retryAt - NOW) / 1000).toBe(interval)
      // 何日続いても長期停止の通知は出さない
      expect(failRepeatedly(10, status).notice).toBeNull()
    }
  )

  test("Retry-After が段階の間隔より長ければ従い、最長1日で打ち切る", () => {
    const followed = planFailure(
      undefined,
      { status: 503, retryAfterSeconds: 3 * HOUR },
      NOW
    )
    expect((followed.record.retryAt - NOW) / 1000).toBe(3 * HOUR)

    const capped = planFailure(
      undefined,
      { status: 503, retryAfterSeconds: 30 * DAY },
      NOW
    )
    expect((capped.record.retryAt - NOW) / 1000).toBe(DAY)

    const shorter = planFailure(
      undefined,
      { status: 503, retryAfterSeconds: 30 },
      NOW
    )
    expect((shorter.record.retryAt - NOW) / 1000).toBe(10 * MINUTE)
  })

  test("原因の種類が変わったら連続失敗を数え直して通知する", () => {
    const previous = failRepeatedly(3, 503).record
    const plan = planFailure(previous, { status: 404 }, previous.retryAt)
    expect(plan.record.failCount).toBe(1)
    expect(plan.notice).toBe("first")
  })

  test("KVのTTLは再取得間隔より長く、連続失敗の記録を引き継げる", () => {
    const plan = planFailure(undefined, { status: 503 }, NOW)
    expect(plan.kvTtlSeconds).toBeGreaterThan(10 * MINUTE)
  })
})

describe("shouldReuseFailure", () => {
  test("再取得時刻より前はキャッシュを使い、過ぎたら取り直す", () => {
    expect(shouldReuseFailure({ retryAt: NOW + 1 }, NOW)).toBe(true)
    expect(shouldReuseFailure({ retryAt: NOW }, NOW)).toBe(false)
  })

  test("retryAt の無い旧形式の失敗キャッシュはTTL切れまで使う", () => {
    expect(shouldReuseFailure({}, NOW)).toBe(true)
  })
})

describe("parseRetryAfter", () => {
  test("秒数とHTTP日付を解釈する", () => {
    expect(parseRetryAfter("120", NOW)).toBe(120)
    expect(
      parseRetryAfter(new Date(NOW + 3600 * 1000).toUTCString(), NOW)
    ).toBe(3600)
  })

  test("空・不正・過去の日付は undefined", () => {
    expect(parseRetryAfter(null, NOW)).toBeUndefined()
    expect(parseRetryAfter("soon", NOW)).toBeUndefined()
    expect(
      parseRetryAfter(new Date(NOW - 1000).toUTCString(), NOW)
    ).toBeUndefined()
  })
})
