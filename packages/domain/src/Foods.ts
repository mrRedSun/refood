import { Option, Schema } from "effect"
import table from "./foods.json" with { type: "json" }
import { sameFoodWord } from "./FoodWords.ts"
import { NutritionPer100g } from "./Nutrition.ts"
import { pairedWords, wordsOf } from "./Pantry.ts"

// What is known about foods, once per food and not per Recipe, and which food an ingredient line
// names. Matching is strict: no match is better than a wrong one, since a wrong figure reads as a
// right one.

const Grams = Schema.Finite.check(Schema.isGreaterThan(0))
const Names = Schema.NonEmptyArray(Schema.NonEmptyString)

/** Where a food's figures are from: USDA FoodData Central, or the usual figures of a food it does not list. */
export const FoodSource = Schema.TaggedUnion({
  Usda: { fdcId: Schema.Int, description: Schema.String },
  Typical: {}
})
export type FoodSource = typeof FoodSource.Type

export const Food = Schema.Struct({
  id: Schema.NonEmptyString,
  source: FoodSource,
  per100g: NutritionPer100g,
  /** The names it goes by, the first of each language being the one to show. */
  en: Names,
  uk: Names,
  /** Names that leave the variety open ("milk"), so figures found by them are approximate. */
  assumed: Schema.optionalKey(Names),
  /** The weight of one of what is counted in pieces: an egg, a garlic clove, a slice of bread. */
  gramsPerPiece: Schema.optionalKey(Grams),
  gramsPerMl: Schema.optionalKey(Grams),
  /** Bought dry and cooked in water. */
  dry: Schema.optionalKey(Schema.Boolean),
  /** The most grams of a line the name is believed in: "перець" is the spice only in a pinch. */
  atMostG: Schema.optionalKey(Grams),
  /** So little energy in the amounts used that a line without an amount counts as nothing. */
  negligible: Schema.optionalKey(Schema.Boolean)
})
export type Food = typeof Food.Type

/** The food an ingredient line names. */
export interface FoodMatch {
  readonly food: Food
  /** The line does not say which variety it is, or says a state the food's figures are not of. */
  readonly assumed: boolean
}

/** What of an ingredient line decides its food. */
export interface NamedLine {
  readonly name: string
  readonly note?: string
}

export type FoodLookup = (line: NamedLine) => Option.Option<FoodMatch>

/** Words that say how a food is cut, sized or served, and leave it the same food. */
const filler = [
  "fresh",
  "finely",
  "coarsely",
  "roughly",
  "thinly",
  "chopped",
  "diced",
  "sliced",
  "grated",
  "peeled",
  "washed",
  "large",
  "medium",
  "small",
  "big",
  "ripe",
  "organic",
  "свіжий",
  "дрібно",
  "крупно",
  "тонко",
  "нарізаний",
  "порізаний",
  "подрібнений",
  "натертий",
  "тертий",
  "очищений",
  "почищений",
  "помитий",
  "великий",
  "середній",
  "невеликий",
  "стиглий",
  "кубиками",
  "соломкою",
  "кільцями",
  "півкільцями",
  "скибочками"
]

/** Phrases that say when or whether, not what. */
const asides =
  /(?<![\p{L}])(?:за смаком|за бажанням|для подачі|для прикраси|to taste|for serving|to serve|optional)(?![\p{L}])/gu

const isFiller = (word: string): boolean => filler.some((other) => sameFoodWord(word, other))

/** The words of a name as they are compared: a percentage stays one word, "2,5 %" as "2.5%". */
const allWords = (name: string): readonly string[] => {
  const text = name
    .toLowerCase()
    .replace(/(\d),(\d)/gu, "$1.$2")
    .replace(/(\d)\s+%/gu, "$1%")
    .replace(asides, " ")
    .trim()
  return text === "" ? [] : wordsOf(text)
}

/** The words of a note that say the food is already cooked, dried or preserved. */
const stateWord =
  /^(?:(?:від|з|по)?вар(?:ен|ян|н)|cooked|precooked|boiled|готов(?:ий|а|е|і|ого|ої|их)$|смажен|обсмажен|fried|roasted|консервов|canned|копчен|smoked|сушен|dried|в'ялен)/u

const statesOf = (words: readonly string[]): readonly string[] => words.filter((word) => stateWord.test(word))

interface Alias {
  readonly food: Food
  readonly words: readonly string[]
  readonly assumed: boolean
}

const aliasesOf = (food: Food): readonly Alias[] => [
  ...[...food.en, ...food.uk].map((name) => ({ food, words: allWords(name), assumed: false })),
  ...(food.assumed ?? []).map((name) => ({ food, words: allWords(name), assumed: true }))
]

const written = (words: readonly string[]): string => [...words].sort().join(" ")

/**
 * The one alias the words of a name pair off with. A name written as an alias has it wins over one
 * that only pairs with another form of its words, and two foods left over are no match.
 */
const named = (aliases: readonly Alias[], words: readonly string[]): Option.Option<Alias> => {
  const paired = aliases.filter((alias) => pairedWords(words, alias.words))
  const exact = paired.filter((alias) => written(alias.words) === written(words))
  const found = exact.length > 0 ? exact : paired
  const [first] = found
  if (first === undefined || found.some((alias) => alias.food.id !== first.food.id)) {
    return Option.none()
  }
  return Option.some(found.find((alias) => !alias.assumed) ?? first)
}

/**
 * The first letters of a name's words. Every form of a word begins with the same letter
 * (`sameFoodWord`), so only names with the same letters can pair off.
 */
const initials = (words: readonly string[]): string =>
  words
    .map((word) => word.charAt(0))
    .sort()
    .join("")

/** A lookup over `foods`. */
export const foodLookup = (foods: readonly Food[]): FoodLookup => {
  const byInitials = new Map<string, Alias[]>()
  for (const alias of foods.flatMap(aliasesOf)) {
    const key = initials(alias.words)
    const group = byInitials.get(key)
    if (group === undefined) {
      byInitials.set(key, [alias])
    } else {
      group.push(alias)
    }
  }
  const found = new Map<string, Option.Option<Alias>>()
  const find = (name: string): Option.Option<Alias> => {
    const known = found.get(name)
    if (known !== undefined) {
      return known
    }
    const match = (words: readonly string[]) => named(byInitials.get(initials(words)) ?? [], words)
    const words = allWords(name)
    // The whole name first, so that "fresh yeast" is not read as the dry "yeast".
    const alias = Option.orElse(match(words), () => match(words.filter((word) => !isFiller(word))))
    found.set(name, alias)
    return alias
  }
  return ({ name, note }) =>
    Option.flatMap(find(name), ({ food, words, assumed }) => {
      // "Rice" with the note "boiled" is not the dry rice its name alone would be.
      const unstated = note === undefined ? [] : statesOf(allWords(note)).filter((state) => !words.includes(state))
      if (unstated.length > 0 && food.dry === true) {
        return Option.none()
      }
      return Option.some({ food, assumed: assumed || unstated.length > 0 })
    })
}

/** The reviewed foods shipped with the app (docs/food-data.md). */
export const referenceList: readonly Food[] = Schema.decodeUnknownSync(Schema.Array(Food))(table)

export const referenceFoods = foodLookup(referenceList)
