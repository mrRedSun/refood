/** A duration written in a step's text, such as "20 minutes" or "1 год 20 хв". */
export interface DurationMatch {
  readonly start: number
  readonly end: number
  readonly seconds: number
}

const number = String.raw`\d+(?:[.,]\d+)?`
// A range such as "10–12" counts from its lower end, when a cook should first look.
const value = String.raw`(${number})(?:\s*(?:[-–—]|to|до)\s*${number})?`
const hours = String.raw`(?:hours?|hrs?|h|годин[аиу]?|год\.?)`
const minutes = String.raw`(?:minutes?|mins?|хвилин[аиу]?|хв\.?)`
const seconds = String.raw`(?:seconds?|secs?|секунд[аиу]?|сек\.?)`
// `\b` knows only Latin letters, so the end of a unit is "no letter follows".
const end = String.raw`(?!\p{L})`
const part = new RegExp(
  String.raw`(?<![\p{L}\d.,])${value}[\s -]*(?:(${hours}${end})|(${minutes}${end})|(${seconds}${end}))`,
  "giu"
)
const glue = /^\s*(?:and|і|та|,)?\s*$/iu

interface Part extends DurationMatch {
  readonly unit: number
}

const partsOf = (text: string): readonly Part[] =>
  [...text.matchAll(part)].map((match) => {
    const [whole, amount = "0", hour, minute] = match
    const unit = hour !== undefined ? 3600 : minute !== undefined ? 60 : 1
    return {
      start: match.index,
      end: match.index + whole.length,
      seconds: Math.round(Number(amount.replace(",", ".")) * unit),
      unit
    }
  })

/** Every duration in the text, in order. Neighbouring units ("1 hour 20 minutes") are one. */
export const findDurations = (text: string): readonly DurationMatch[] => {
  const merged: Part[] = []
  for (const next of partsOf(text)) {
    const last = merged.at(-1)
    if (last !== undefined && next.unit < last.unit && glue.test(text.slice(last.end, next.start))) {
      merged[merged.length - 1] = { ...next, start: last.start, seconds: last.seconds + next.seconds }
    } else {
      merged.push(next)
    }
  }
  return merged.flatMap(({ start, end, seconds }) => (seconds > 0 ? [{ start, end, seconds }] : []))
}

export const splitDuration = (total: number) => ({
  hours: Math.floor(total / 3600),
  minutes: Math.floor((total % 3600) / 60),
  seconds: total % 60
})
