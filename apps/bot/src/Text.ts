import { clipText } from "@refood/domain"

/** The longest message Telegram accepts, in UTF-16 units, counted after it parses the markup. */
export const telegramLimit = 4096

export const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })

/** Where to cut a chunk: after its last line break or space, if that keeps at least half of it. */
const cutOf = (head: string, limit: number): number => {
  let afterLine = 0
  let afterSpace = 0
  for (const { index, segment } of segmenter.segment(head)) {
    if (segment === "\n" || segment === "\r\n") {
      afterLine = index + segment.length
    } else if (segment === " ") {
      afterSpace = index + 1
    }
  }
  const preferred = afterLine >= limit / 2 ? afterLine : afterSpace
  return preferred >= limit / 2 ? preferred : head.length
}

/**
 * Splits a plain text into messages of at most `limit` UTF-16 units, never inside a grapheme. At
 * most `maxParts` are returned, and the last one ends in an ellipsis when text was left out. A
 * single grapheme longer than the limit cannot be sent and is dropped.
 */
export const splitMessage = (text: string, limit = telegramLimit, maxParts = 5): readonly string[] => {
  const parts: string[] = []
  let rest = text
  while (rest.trim() !== "" && parts.length < maxParts) {
    if (parts.length === maxParts - 1) {
      parts.push(clipText(rest, limit, { measure: "utf16", ellipsis: "…" }))
      break
    }
    const head = clipText(rest, limit, { measure: "utf16" })
    if (head === "") {
      const first = segmenter.segment(rest)[Symbol.iterator]().next().value
      rest = rest.slice(first?.segment.length ?? rest.length)
      continue
    }
    const cut = head === rest ? head.length : cutOf(head, limit)
    parts.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  return parts.filter((part) => part.trim() !== "")
}
