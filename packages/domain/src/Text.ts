/** How an outside limit counts the length of a text. */
export type LengthMeasure = "graphemes" | "utf16" | "utf8"

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })

/** UTF-8 length counted from code points, so the domain needs no runtime's `TextEncoder`. */
const utf8Length = (text: string): number => {
  let bytes = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

const lengthOf = (text: string, measure: LengthMeasure): number => {
  switch (measure) {
    case "graphemes":
      return Array.from(segmenter.segment(text)).length
    case "utf16":
      return text.length
    case "utf8":
      return utf8Length(text)
  }
}

/**
 * Clips a text so that it fits a limit without splitting a grapheme: a Cyrillic letter with a
 * combining mark, an emoji sequence or a flag stays whole or is dropped whole. When the text has to
 * be clipped, `ellipsis` is appended and counts toward the limit.
 *
 * Telegram counts UTF-16 units, so a bot message is clipped with `measure: "utf16"`. A limit that
 * is not a number, or below zero, clips everything away.
 */
export const clipText = (
  text: string,
  limit: number,
  options: { readonly measure?: LengthMeasure; readonly ellipsis?: string } = {}
): string => {
  const measure = options.measure ?? "graphemes"
  const ellipsis = options.ellipsis ?? ""
  if (Number.isNaN(limit) || limit < 0) {
    return ""
  }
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
