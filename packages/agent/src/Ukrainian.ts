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
  { say: "цукіні або кабачок", never: ["цуккіні", "цукини"] },
  { say: "за смаком", never: ["по вкусу"] },
  { say: "для подавання", never: ["для подачі"] },
  { say: "на малому вогні", never: ["на повільному вогні", "на медленному вогні"] },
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

/** A Latin name or abbreviation with a Ukrainian ending, as people write it: Tefal'а, SMSка. */
const endedName = /^\p{Script=Latin}+['’ʼ](?![яюєї])\p{Script=Cyrillic}+$/iu
const endedAbbreviation = /^(?:(?=\p{Lu})\p{Script=Latin}){2,}(?:(?=\p{Ll})\p{Script=Cyrillic})+$/u

/**
 * A mixed word in one script, when only look-alike letters stand in the way. The letters with no
 * twin say which script the word is; when both have none, the word stays as it is.
 */
const repairedWord = (word: string): string => {
  if (!mixesScripts(word) || endedName.test(word)) {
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
  return asLatin && !endedAbbreviation.test(word) ? swapped(word, toLatin) : word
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
/** «Понеділок», «вівторок» and «четвер» are masculine, the other days feminine. */
const isMasculine = (day: number): boolean => day === 0 || day === 1 || day === 3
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
const space = "[^\\S\\n]"
const monthName = `(?:${months.join("|")})(?![\\p{L}'’ʼ])`
/** What makes "5.01" an amount rather than a date. */
const measured = `(?!${space}*(?:[%₴]|(?:грн|кг|г|мл|л|шт|ккал|год|хв)(?!\\p{L})))`
const date = `(?<!\\d)(?<!\\d[.,:])\\d{1,2}(?:${space}+${monthName}(?:${space}+\\d{4}(?!\\d))?|\\.(?:0[1-9]|1[0-2])(?:\\.\\d{4}|\\.\\d{2})?(?![\\d\\p{L}])${measured})`
/** Several days under one month, such as "28–30 грудня". */
const dateRange = `(?<!\\d)\\d{1,2}(?:${space}*[-–—]${space}*|${space}+(?:і|й|та|чи|або|по|до)${space}+)${date}`
/** What may stand between a weekday and its date, on one line, a table's cell border included. */
const gapMark = `(?:${space}|[,|*_:()–—-])`
const gap = `${gapMark}{1,8}`
const joiner = "(?:і|й|та|чи|або|по|до)(?![\\p{L}'’ʼ])"
const link = `${gap}(?:${joiner}(?:${space}|[*_]){1,3})?`

const preposition = "(?:у|в|на|про|через|за|під)"
/** A word that agrees with the weekday after it, which another weekday may not fit. */
const agreeing =
  "(?:цей|цього|ця|цю|цієї|той|того|та|ту|тієї|кожен|(?:наступн|минул|найближч|кожн|перш|друг|останн)(?:ий|ій|ого|ього|а|я|у|ю|ої|ьої))"
const lead = `(?<![\\p{L}'’ʼ])(?:${preposition}|${agreeing})(?![\\p{L}'’ʼ])`
const quoteMark = '[«"“„][*_]*'

const token = `(?:${dateRange}|${date}|${weekday})`
/** Weekdays and dates that follow one another, with the word or quotation mark before them. */
const runs = new RegExp(
  `(?<quoted>${quoteMark})?(?:(?<before>${lead})(?:${space}|[*_]){1,4})?(?<days>${token}(?:${link}${token})*)`,
  "giu"
)
const tokens = new RegExp(`(?<range>${dateRange})|(?<date>${date})|(?<weekday>${weekday})`, "giu")
const onlyGap = new RegExp(`^${gap}$`, "u")
const isPreposition = new RegExp(`^${preposition}$`, "iu")

/** A date in this week or the next, with its weekday (0 is Monday). */
interface CalendarDay {
  readonly at: IsoDate
  readonly weekday: number
  readonly day: number
  readonly month: number
}

const dayOf = (at: IsoDate): number => Number(at.slice(8, 10))
const monthOf = (at: IsoDate): number => Number(at.slice(5, 7))

/** The dates the chef is told of: no day of the month comes twice among them. */
const calendarOf = (today: IsoDate): readonly CalendarDay[] =>
  Array.from({ length: 14 }, (_, offset) => {
    const at = addDays(mondayOf(today), offset)
    return { at, weekday: offset % 7, day: dayOf(at), month: monthOf(at) }
  })

const likeCase = (written: string, word: string): string => {
  if (written === written.toUpperCase()) {
    return word.toUpperCase()
  }
  return written.startsWith(written.charAt(0).toUpperCase()) ? word.charAt(0).toUpperCase() + word.slice(1) : word
}

/** The `right` weekday in the form `written` has after `before`, or none when the sentence would break. */
const inPlaceOf = (written: string, right: number, before: string): string | undefined => {
  const named = weekdayAt(written)
  if (named === undefined) {
    return undefined
  }
  const afterPreposition = isPreposition.test(before)
  if (before !== "" && !afterPreposition && isMasculine(named.day) !== isMasculine(right)) {
    return undefined
  }
  // «Понеділок» reads the same as a subject and after «у»; «середа» does not.
  const form = named.form === 0 && afterPreposition ? 1 : named.form
  const word = weekdayForms[right]?.[form]
  return word === undefined ? undefined : likeCase(written, word)
}

interface Pair {
  readonly weekday: string
  readonly date: string
}

/**
 * A weekday and a date as the calendar has them. A date of the calendar with another weekday gets
 * its own; the right weekday with a month next to the right one gets the right month. Dates outside
 * the calendar say nothing, and stay.
 */
const checked = (calendar: readonly CalendarDay[], pair: Pair, before: string): Pair => {
  const [, dayText = "", between = "", monthText = "", year = ""] =
    /^(\d+)(\.|\s+)(\d+|\p{L}+)(?:[.\s]+(\d+))?$/u.exec(pair.date) ?? []
  const month = between === "." ? Number(monthText) : months.indexOf(monthText.toLowerCase()) + 1
  const named = weekdayAt(pair.weekday)
  const known = calendar.find((each) => each.day === Number(dayText))
  if (named === undefined || known?.at.slice(0, 4).endsWith(year) !== true) {
    return pair
  }
  if (known.month === month) {
    return known.weekday === named.day
      ? pair
      : { ...pair, weekday: inPlaceOf(pair.weekday, known.weekday, before) ?? pair.weekday }
  }
  const apart = (known.month - month + 12) % 12
  // Four weeks away the same day of the month has the same weekday, so that date may well be meant.
  const isRightAsWritten = [-28, 28].some((days) => {
    const at = addDays(known.at, days)
    return dayOf(at) === known.day && monthOf(at) === month
  })
  if (known.weekday !== named.day || (apart !== 1 && apart !== 11) || isRightAsWritten) {
    return pair
  }
  const right = between === "." ? String(known.month).padStart(2, "0") : (months[known.month - 1] ?? monthText)
  return { ...pair, date: `${dayText}${between}${right}${pair.date.slice(`${dayText}${between}${monthText}`.length)}` }
}

interface Token {
  readonly kind: "weekday" | "date" | "range"
  readonly text: string
  readonly from: number
}

/**
 * `days` with each weekday and its date agreeing. Only a run that is plainly pairs is touched, such
 * as "пн 4.01, вт 5.01": in "з понеділка по неділю, 28 грудня – 3 січня" no date belongs to one day.
 */
const repairRun = (calendar: readonly CalendarDay[], days: string, before: string): string => {
  const found = Array.from(days.matchAll(tokens), ({ 0: text, groups, index }): Token => {
    const kind = groups?.["weekday"] !== undefined ? "weekday" : groups?.["date"] !== undefined ? "date" : "range"
    return { kind, text, from: index }
  })
  const pairs = found.flatMap((first, index) => {
    const second = found[index + 1]
    return index % 2 === 0 && second !== undefined ? [{ first, second }] : []
  })
  const opening = found[0]?.kind
  const arePairs =
    found.length % 2 === 0 &&
    pairs.every(
      ({ first, second }) =>
        first.kind === opening &&
        second.kind === (opening === "weekday" ? "date" : "weekday") &&
        onlyGap.test(days.slice(first.from + first.text.length, second.from))
    )
  if (!arePairs) {
    return days
  }
  return pairs
    .map(({ first, second }, index) => {
      const between = days.slice(first.from + first.text.length, second.from)
      const end = second.from + second.text.length
      const rest = days.slice(end, pairs[index + 1]?.first.from ?? days.length)
      if (first.kind === "weekday") {
        const right = checked(calendar, { weekday: first.text, date: second.text }, index === 0 ? before : "")
        return `${right.weekday}${between}${right.date}${rest}`
      }
      const right = checked(calendar, { weekday: second.text, date: first.text }, "")
      return `${right.date}${between}${right.weekday}${rest}`
    })
    .join("")
}

/**
 * Puts right every weekday written beside a date of this week or the next. What opens with a
 * quotation mark is somebody's words, and stays.
 */
export const repairDays = (text: string, today: IsoDate): string => {
  const calendar = calendarOf(today)
  return Array.from(text.matchAll(runs)).reduceRight((mended, { 0: whole, groups, index }) => {
    const days = groups?.["days"] ?? ""
    if (groups?.["quoted"] !== undefined) {
      return mended
    }
    const from = index + whole.length - days.length
    return `${mended.slice(0, from)}${repairRun(calendar, days, groups?.["before"] ?? "")}${mended.slice(from + days.length)}`
  }, text)
}

/** Everything code corrects in what the chef wrote. */
export const polish = (text: string, today: IsoDate): string => repairDays(repairScripts(text), today)

/** A word still being written, at the end of the text. */
const openWord = /[\p{L}\p{M}'’ʼ]+$/u
/**
 * Weekdays, dates and the words among them at the end of the text, which the next piece may go on
 * with. A number may have a unit right after it ("5.01кг"), so it waits for that word too.
 */
const openRun = new RegExp(
  `(?:${quoteMark})?(?:(?:${lead}|${weekday}|${monthName}|(?<![\\p{L}'’ʼ])${joiner})${gapMark}{1,12}|(?<!\\d)\\d{1,4}(?:\\.\\d{1,4}){0,2}(?!\\d)${gapMark}{0,12})*(?:(?<![\\p{L}'’ʼ])[\\p{L}'’ʼ]*|(?<!\\d)\\d{1,4}(?:\\.\\d{0,4}){0,2})$`,
  "iu"
)

/** Where the part of `text` begins that a later piece could still change. */
const openFrom = (text: string): number => {
  const from = Math.min(...[openWord, openRun].map((pattern) => pattern.exec(text)?.index ?? text.length))
  // A run already whole is not cut in two.
  const across = [...text.matchAll(runs)].find((run) => run.index < from && from < run.index + run[0].length)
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
 * Corrects a reply as it streams. Only the word being written waits, with the weekdays and dates
 * right before it: a few words, never the reply.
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
