/** How an outside limit counts the length of a text. */
export type LengthMeasure = "graphemes" | "utf16" | "utf8"

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })
const encoder = new TextEncoder()

const lengthOf = (text: string, measure: LengthMeasure): number => {
  switch (measure) {
    case "graphemes":
      return Array.from(segmenter.segment(text)).length
    case "utf16":
      return text.length
    case "utf8":
      return encoder.encode(text).length
  }
}

/**
 * Clips a text so that it fits a limit without splitting a grapheme: a Cyrillic letter with a
 * combining mark, an emoji sequence or a flag stays whole or is dropped whole. When the text has to
 * be clipped, `ellipsis` is appended and counts toward the limit.
 *
 * Telegram counts UTF-16 units, so a bot message is clipped with `measure: "utf16"`.
 */
export const clipText = (
  text: string,
  limit: number,
  options: { readonly measure?: LengthMeasure; readonly ellipsis?: string } = {}
): string => {
  const measure = options.measure ?? "graphemes"
  const ellipsis = options.ellipsis ?? ""
  if (lengthOf(text, measure) <= limit) {
    return text
  }
  const room = limit - lengthOf(ellipsis, measure)
  if (room <= 0) {
    return ""
  }
  let kept = ""
  let used = 0
  for (const { segment } of segmenter.segment(text)) {
    const size = lengthOf(segment, measure)
    if (used + size > room) {
      break
    }
    kept += segment
    used += size
  }
  return kept + ellipsis
}
