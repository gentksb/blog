import { watchActiveHeading } from "@lib/activeHeading"
import { getIndentClass } from "@lib/headings"
import { useEffect, useMemo, useState } from "react"

interface Heading {
  depth: number
  slug: string
  text: string
}

interface Props {
  headings: Heading[]
}

export default function StickyToc({ headings }: Props) {
  const [activeId, setActiveId] = useState<string>("")

  // h2とh3のみを表示（メモ化して再レンダリングを防ぐ）
  const filteredHeadings = useMemo(
    () => headings.filter((h) => h.depth === 2 || h.depth === 3),
    [headings]
  )

  useEffect(
    () =>
      watchActiveHeading(
        filteredHeadings.map((h) => h.slug),
        setActiveId
      ),
    [filteredHeadings]
  )

  if (filteredHeadings.length === 0) {
    return null
  }

  return (
    <nav
      className="sticky top-24 hidden xl:block"
      aria-labelledby="toc-heading"
    >
      <div className="mb-4 border-b border-line pb-2">
        <h2 id="toc-heading" className="text-sm font-bold text-ink-muted">
          目次
        </h2>
      </div>
      <ul className="space-y-2 text-sm">
        {filteredHeadings.map((heading) => {
          const isActive = activeId === heading.slug
          return (
            <li key={heading.slug} className={getIndentClass(heading.depth)}>
              <a
                href={`#${heading.slug}`}
                className={`block transition-colors focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  isActive
                    ? "font-semibold text-accent"
                    : "text-ink-subtle hover:text-accent"
                }`}
                aria-current={isActive ? "location" : undefined}
              >
                {heading.text}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
