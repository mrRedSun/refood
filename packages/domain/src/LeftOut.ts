import { namesFood } from "./FoodMention.ts"

// The parts of a Member's message that no recorded change speaks of. There is no dictionary of foods
// here: code can tell that a part names nothing recorded, and only sometimes that it speaks of food.

export interface LeftOutPart {
  /** The Member's own words, without the mark that ended them. */
  readonly text: string
  /** It names a food the Pantry holds, or gives a weighed amount: sure enough to tell the Member. */
  readonly certain: boolean
}

/** Words whose full stop ends no sentence, unless a capital letter follows. */
const abbreviations = new Set(
  "г гр кг мг мл л шт уп пач бут ст ч т д напр ок oz lb lbs pcs pkg tbsp tsp approx e.g i.e".split(" ")
)

/** A semicolon, a line break, or sentence marks with space or nothing after them: "1.5" has neither. */
const boundary = /[;\n]+|[.!?…]+(?=\s|$)/gu

const endsSentence = (message: string, mark: RegExpExecArray): boolean => {
  if (mark[0] !== ".") {
    return true
  }
  const before = /[\p{L}.]*$/u.exec(message.slice(0, mark.index))?.[0] ?? ""
  return !abbreviations.has(before.toLowerCase()) || /^\s*\p{Lu}/u.test(message.slice(mark.index + 1))
}

const sentences = (message: string): readonly string[] => {
  const parts: string[] = []
  let start = 0
  for (const mark of message.matchAll(boundary)) {
    if (endsSentence(message, mark)) {
      parts.push(message.slice(start, mark.index))
      start = mark.index + mark[0].length
    }
  }
  parts.push(message.slice(start))
  return parts.map((part) => part.trim()).filter((part) => /\p{L}/u.test(part))
}

/** A number with a unit of weight, volume or count, such as "400 г" or "1.5kg". */
const amount =
  /(?<![\p{L}\p{N}])\p{N}+(?:[.,]\p{N}+)?\s?(?:г|гр|кг|мл|л|шт|грам\p{L}*|кілограм\p{L}*|літр\p{L}*|штук\p{L}*|g|kg|ml|l|oz|lbs?|pcs|grams?|kilos?|lit(?:re|er)s?)(?![\p{L}\p{N}])/iu

/**
 * The parts of `message` that name none of the `recorded` foods; `held` are the foods the Pantry had.
 * None when no part names a recorded food: the names were then written in other words than the
 * Member's, and nothing can be said about what is missing. So one sentence is never left out.
 */
export const leftOutParts = (
  message: string,
  recorded: readonly string[],
  held: readonly string[]
): readonly LeftOutPart[] => {
  const parts = sentences(message)
  const left = parts.filter((part) => !recorded.some((name) => namesFood(part, name)))
  return left.length === parts.length
    ? []
    : left.map((text) => ({ text, certain: amount.test(text) || held.some((name) => namesFood(text, name)) }))
}
