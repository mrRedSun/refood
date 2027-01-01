import { addDays, type IsoDate, mondayOf } from "@refood/domain"

// What code holds the chef's Ukrainian to, because a model does not always: no word written half in
// Latin letters, and no weekday beside a date it does not fall on. Everything here is pure, and
// works on finished words, so a streamed reply is corrected as it arrives, with no second pass.

/** Words a model slips on: what to say, and what never to, as the evaluation also counts it. */
export const frequentSlips: readonly { readonly say: string; readonly never: readonly string[] }[] = [
  { say: "кисломолочний сир", never: ["творог", "творогу", "творогом"] },
  { say: "родзинки", never: ["ізюм", "изюм", "ізюму"] },
  { say: "борошно", never: ["мука", "муки", "муку"] },
  { say: "вершки", never: ["сливки", "сливок"] },
  { say: "кріп", never: ["укроп", "укропу"] },
  { say: "квасоля", never: ["фасоль", "фасолі", "фасолю"] },
  { say: "дрібка", never: ["щепотка", "щепотку"] },
  { say: "нут", never: ["чікпіс", "чикпі"] },
  { say: "кабачок", never: ["цуккіні"] },
  { say: "за смаком", never: ["по вкусу"] },
  { say: "для подавання", never: ["для подачі"] },
  { say: "на малому вогні", never: ["на медленному вогні"] },
  { say: "протягом 10 хвилин", never: ["на протязі"] },
  { say: "наступний", never: ["слідуючий", "слідуюча", "слідуюче"] },
  { say: "будь-який", never: ["любий", "любу"] }
]

/** Latin letters and the Cyrillic letters that look the same. */
const twins: readonly (readonly [latin: string, cyrillic: string])[] = [
  ["a", "а"],
  ["c", "с"],
  ["e", "е"],
  ["i", "і"],
  ["k", "к"],
  ["o", "о"],
  ["p", "р"],
  ["x", "х"],
  ["y", "у"],
  ["ï", "ї"],
  ["A", "А"],
  ["B", "В"],
  ["C", "С"],
  ["E", "Е"],
  ["H", "Н"],
  ["I", "І"],
  ["K", "К"],
  ["M", "М"],
  ["O", "О"],
  ["P", "Р"],
  ["T", "Т"],
  ["X", "Х"],
  ["Ï", "Ї"]
]
const toCyrillic: ReadonlyMap<string, string> = new Map(twins)
const toLatin: ReadonlyMap<string, string> = new Map(twins.map(([latin, cyrillic]) => [cyrillic, latin]))

/** A word with its apostrophes; a hyphen or a digit ends it, so "Wi-Fi-мережа" is three words. */
const words = /[\p{L}\p{M}'’ʼ]+/gu
const latinLetter = /\p{Script=Latin}/u
const cyrillicLetter = /\p{Script=Cyrillic}/u

export const mixesScripts = (word: string): boolean => latinLetter.test(word) && cyrillicLetter.test(word)

const swapped = (word: string, table: ReadonlyMap<string, string>): string =>
  Array.from(word, (letter) => table.get(letter) ?? letter).join("")

/**
 * A mixed word in one script, when only look-alike letters stand in the way. The letters with no
 * twin say which script the word is; when both have none, the word stays as it is.
 */
const repairedWord = (word: string): string => {
  if (!mixesScripts(word)) {
    return word
  }
  const letters = Array.from(word)
  const latin = letters.filter((letter) => latinLetter.test(letter))
  const cyrillic = letters.filter((letter) => cyrillicLetter.test(letter))
  const asCyrillic = latin.every((letter) => toCyrillic.has(letter))
  const asLatin = cyrillic.every((letter) => toLatin.has(letter))
  if (asCyrillic && asLatin) {
    // Every letter could be either: the majority wins, and a tie is Ukrainian.
    return latin.length > cyrillic.length ? swapped(word, toLatin) : swapped(word, toCyrillic)
  }
  if (asCyrillic) {
    return swapped(word, toCyrillic)
  }
  return asLatin ? swapped(word, toLatin) : word
}

/** Repairs look-alike letters. Words in one script, such as units and brands, are left alone. */
export const repairScripts = (text: string): string => text.replace(words, repairedWord)

/** `value` with every string in it repaired, such as the arguments of a call that writes a Recipe. */
export const repairStrings = (value: unknown): unknown => {
  if (typeof value === "string") {
    return repairScripts(value)
  }
  if (Array.isArray(value)) {
    return value.map(repairStrings)
  }
  return typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, repairStrings(item)]))
    : value
}

/** Each weekday, Monday first, as a reply writes it: as a subject, after «у», after «з», and short. */
const weekdayForms: readonly (readonly string[])[] = [
  ["понеділок", "понеділок", "понеділка", "пн"],
  ["вівторок", "вівторок", "вівторка", "вт"],
  ["середа", "середу", "середи", "ср"],
  ["четвер", "четвер", "четверга", "чт"],
  ["п'ятниця", "п'ятницю", "п'ятниці", "пт"],
  ["субота", "суботу", "суботи", "сб"],
  ["неділя", "неділю", "неділі", "нд"]
]
const months: readonly string[] = [
  "січня",
  "лютого",
  "березня",
  "квітня",
  "травня",
  "червня",
  "липня",
  "серпня",
  "вересня",
  "жовтня",
  "листопада",
  "грудня"
]

const plainApostrophe = (word: string): string => word.toLowerCase().replace(/[’ʼ]/gu, "'")

const weekdayAt = (word: string): { readonly day: number; readonly form: number } | undefined => {
  const plain = plainApostrophe(word)
  const day = weekdayForms.findIndex((forms) => forms.includes(plain))
  return day === -1 ? undefined : { day, form: weekdayForms[day]?.indexOf(plain) ?? 0 }
}

const weekday = `(?<![\\p{L}'’ʼ])(?:${[...new Set(weekdayForms.flat())]
  .sort((a, b) => b.length - a.length)
  .join("|")
  .replaceAll("'", "['’ʼ]")})(?![\\p{L}'’ʼ])`
/** What may stand between a weekday and its date, on one line, a table's cell border included. */
const gap = "(?:[^\\S\\n]|[,|*_:()–—-]){1,8}"
const date = `(?<!\\d)\\d{1,2}(?:[^\\S\\n]+(?:${months.join("|")})(?![\\p{L}'’ʼ])|\\.(?:0[1-9]|1[0-2])(?![\\d\\p{L}]))`
const pairs = new RegExp(`(${weekday})(${gap})(${date})|(${date})(${gap})(${weekday})`, "giu")

/** The weekday (0 is Monday), day and month of a date in this week or the next. */
interface CalendarDay {
  readonly weekday: number
  readonly day: number
  readonly month: number
}

/** The dates the chef is told of: no day of the month comes twice among them. */
const calendarOf = (today: IsoDate): readonly CalendarDay[] =>
  Array.from({ length: 14 }, (_, offset) => {
    const at = addDays(mondayOf(today), offset)
    return { weekday: offset % 7, day: Number(at.slice(8, 10)), month: Number(at.slice(5, 7)) }
  })

const likeCase = (written: string, word: string): string =>
  written.startsWith(written.charAt(0).toUpperCase()) ? word.charAt(0).toUpperCase() + word.slice(1) : word

/**
 * A weekday and a date as the calendar has them. A date of the calendar with another weekday gets
 * its own; the right weekday with a month next to the right one gets the right month. Dates outside
 * the calendar say nothing, and stay.
 */
const checked = (
  calendar: readonly CalendarDay[],
  writtenWeekday: string,
  writtenDate: string
): { readonly weekday: string; readonly date: string } => {
  const same = { weekday: writtenWeekday, date: writtenDate }
  const named = weekdayAt(writtenWeekday)
  const [, dayText = "", between = "", monthText = ""] = /^(\d+)(\.|\s+)(.+)$/u.exec(writtenDate) ?? []
  const month = between === "." ? Number(monthText) : months.indexOf(monthText.toLowerCase()) + 1
  const known = calendar.find((each) => each.day === Number(dayText))
  if (named === undefined || known === undefined) {
    return same
  }
  if (known.month === month) {
    const right = weekdayForms[known.weekday]?.[named.form]
    return known.weekday === named.day || right === undefined
      ? same
      : { ...same, weekday: likeCase(writtenWeekday, right) }
  }
  const apart = (known.month - month + 12) % 12
  if (known.weekday !== named.day || (apart !== 1 && apart !== 11)) {
    return same
  }
  const monthName = between === "." ? String(known.month).padStart(2, "0") : (months[known.month - 1] ?? monthText)
  return { ...same, date: `${dayText}${between}${monthName}` }
}

/** Puts right every weekday written beside a date of this week or the next. */
export const repairDays = (text: string, today: IsoDate): string => {
  const calendar = calendarOf(today)
  return text.replace(pairs, (...match: readonly (string | undefined)[]) => {
    const [whole = "", dayFirst, firstGap = "", dateAfter = "", dateFirst = "", secondGap = "", dayAfter] = match
    if (dayFirst !== undefined) {
      const right = checked(calendar, dayFirst, dateAfter)
      return `${right.weekday}${firstGap}${right.date}`
    }
    if (dayAfter !== undefined) {
      const right = checked(calendar, dayAfter, dateFirst)
      return `${right.date}${secondGap}${right.weekday}`
    }
    return whole
  })
}

/** Everything code corrects in what the chef wrote. */
export const polish = (text: string, today: IsoDate): string => repairDays(repairScripts(text), today)

/** A word still being written, at the end of the text. */
const openWord = /[\p{L}\p{M}'’ʼ]+$/u
/** A weekday or a date at the end of the text that the next piece may still complete into a pair. */
const openPairs: readonly RegExp[] = [
  new RegExp(`${weekday}(?:${gap}(?:\\d{1,2}(?:\\.\\d{0,2}|[^\\S\\n]+[\\p{L}]*)?)?)?$`, "iu"),
  new RegExp(`(?<!\\d)\\d{1,2}(?:\\.\\d{0,2}|[^\\S\\n]+\\p{L}*)?(?:${gap}[\\p{L}'’ʼ]*)?$`, "iu")
]

/** Where the part of `text` begins that a later piece could still change. */
const openFrom = (text: string): number => {
  const from = Math.min(...[openWord, ...openPairs].map((pattern) => pattern.exec(text)?.index ?? text.length))
  // A pair already whole is not cut in two.
  const across = [...text.matchAll(pairs)].find((pair) => pair.index < from && from < pair.index + pair[0].length)
  return across?.index ?? from
}

export interface Mender {
  /** Takes the next piece of a reply and gives back what can be shown of it, corrected. */
  readonly push: (piece: string) => string
  /** What was held back, once nothing more is coming. */
  readonly flush: () => string
  /** Forgets what was held back, for words that were taken back. */
  readonly drop: () => void
}

/**
 * Corrects a reply as it streams. Only the word being written waits, with a weekday or date it may
 * belong to: a few characters, never the reply.
 */
export const makeMender = (today: IsoDate): Mender => {
  let held = ""
  return {
    push: (piece) => {
      const text = held + piece
      const from = openFrom(text)
      held = text.slice(from)
      return polish(text.slice(0, from), today)
    },
    flush: () => {
      const rest = polish(held, today)
      held = ""
      return rest
    },
    drop: () => {
      held = ""
    }
  }
}
