import { Option, Schema } from "effect"
import table from "./foods.json" with { type: "json" }
import { sameFoodWord } from "./FoodWords.ts"
import { NutritionPer100g } from "./Nutrition.ts"
import { pairedWords, wordsOf } from "./Pantry.ts"
import type { Ingredient } from "./Recipe.ts"

// What is known about foods, once per food and not per Recipe, and which food an ingredient line
// names. Matching is strict: no match is better than a wrong one, since a wrong figure reads as a
// right one.

const Grams = Schema.Finite.check(Schema.isGreaterThan(0))
const Names = Schema.NonEmptyArray(Schema.NonEmptyString)

/**
 * Where a food's figures are from: USDA FoodData Central, the usual figures of a food it does not
 * list, the model's estimate of a food the list does not know, or a Member of the Household, whose
 * correction comes before all of them.
 */
export const FoodSource = Schema.TaggedUnion({
  Usda: { fdcId: Schema.Int, description: Schema.String },
  Typical: {},
  Estimate: {},
  Household: {}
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
  negligible: Schema.optionalKey(Schema.Boolean),
  /** What of the weight is eaten, for a food sold with its bones. */
  edibleShare: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0.1, maximum: 1 })))
})
export type Food = typeof Food.Type

/** The food an ingredient line names. */
export interface FoodMatch {
  readonly food: Food
  /** The line does not say which variety it is, or says a state the food's figures are not of. */
  readonly assumed: boolean
  /** What of the line's stated weight is eaten, when that weight includes bones. */
  readonly edibleShare: Option.Option<number>
  /** Which of the food's weights are an estimate's, the list having none. */
  readonly borrowed: { readonly piece: boolean; readonly ml: boolean }
}

/** What of an ingredient line decides its food. */
export interface NamedLine {
  readonly name: string
  readonly note?: string | undefined
  /** What the line states of how much, for a name that is believed only in small amounts. */
  readonly amount?: Ingredient["amount"]
  readonly grams?: Ingredient["grams"]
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
  "drained",
  "rinsed",
  "відціджений",
  "промитий",
  "кубиками",
  "соломкою",
  "кільцями",
  "півкільцями",
  "скибочками"
]

/** Phrases that say when or whether, not what. */
const asides =
  /(?<![\p{L}])(?:за смаком|за бажанням|для подавання|для подачі|для прикраси|to taste|for serving|to serve|optional)(?![\p{L}])/gu

export const isFiller = (word: string): boolean => filler.some((other) => sameFoodWord(word, other))

/** Ways to say that a food comes from a can, each read as the one word the names use. */
const cannedPhrases: readonly (readonly [RegExp, string])[] = [
  [/(?<![\p{L}])(?:(?:from|in) (?:(?:a|the) )?(?:can|tin)|tinned)(?![\p{L}])/gu, "canned"],
  [/(?<![\p{L}])(?:з|із) (?:консервної )?(?:банки|бляшанки)(?![\p{L}])/gu, "консервований"]
]

/** The words of a name as they are compared: a percentage stays one word, "2,5 %" as "2.5%". */
export const allWords = (name: string): readonly string[] => {
  let text = name
    .toLowerCase()
    .replace(/(\d),(\d)/gu, "$1.$2")
    .replace(/(\d)\s+%/gu, "$1%")
    .replace(asides, " ")
  text = cannedPhrases.reduce((read, [phrase, word]) => read.replace(phrase, word), text).trim()
  return text === "" ? [] : wordsOf(text)
}

/** An ending of a participle. The nouns "смаження" and "варення" have none of them. */
const ending = "(?:ий|ій|а|о|е|є|і|у|ю|ого|ої|ому|ою|им|ими|их|ім)$"

/** A word that says the food is dried. */
const driedWord = new RegExp(`^(?:dried$|(?:сушен|в'ялен)${ending})`, "u")

/** A word that says the food is already cooked or preserved. */
const cookedWord = new RegExp(
  `^(?:(?:cooked|precooked|boiled|fried|roasted|smoked|canned)$|(?:(?:від|з|по)?вар(?:ен|ян|н)|(?:об|під)?смажен|консервован|копчен|готов)${ending})`,
  "u"
)

/** The words among these that say a state, each half of a compound such as "sun-dried" counted. */
const statesOf = (words: readonly string[]): readonly string[] =>
  words.flatMap((word) => word.split("-")).filter((word) => driedWord.test(word) || cookedWord.test(word))

const percentage = /^\d+(?:\.\d+)?%$/u

const bonesGone = /без кіст|м'якоть|boneless|bone removed|deboned/u
const bonesIn = /на кіст|з кіст|bone-in|with (?:the )?bones?/u
const meatItself = /(?<![\p{L}])(?:м'яс|meat(?![\p{L}]))/u

/** Whether a line says its bones are gone, or names the meat and not the bird or animal. */
const isBoneless = (text: string): boolean => {
  const read = text.toLowerCase().replace(/[’ʼ]/gu, "'")
  return bonesGone.test(read) || (meatItself.test(read) && !bonesIn.test(read))
}

/** Words that say how a food is bought: dry, or soaked from dry. */
const drynessWord = /^(?:dry|soaked|raw|сух|замочен|сир(?:ий|а|е|і)$)/u

/** The words of a note that say which state or which percentage of a food is meant. */
export const identityOfNote = (note: string | undefined): readonly string[] => {
  const words = note === undefined ? [] : allWords(note)
  return [...statesOf(words), ...words.filter((word) => percentage.test(word) || drynessWord.test(word))]
}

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

/** What is true of a food whatever line names it. */
interface Traits {
  /** One of its names says it is dried, so a note saying so changes nothing. */
  readonly dried: boolean
  /** One of its names states a percentage, so another percentage is another food. */
  readonly byPercentage: boolean
}

const traitsOf = (food: Food): Traits => {
  const words = aliasesOf(food).flatMap((alias) => alias.words)
  return {
    dried: statesOf(words).some((word) => driedWord.test(word)),
    byPercentage: words.some((word) => percentage.test(word))
  }
}

/**
 * The parts of a note that may finish a name: all of it, each part between commas or brackets, and a
 * percentage by itself ("жирністю 2,5%").
 */
const noteParts = (note: string): readonly (readonly string[])[] => {
  const words = allWords(note)
  return [
    words,
    ...note.split(/[;()]|,(?!\d)/u).map(allWords),
    ...words.filter((word) => percentage.test(word)).map((word) => [word])
  ].filter((part) => part.length > 0)
}

/**
 * What the note's states and percentages make of the food that was found: the same food, the food
 * approximately, or no food at all.
 */
const suits = (alias: Alias, traits: Traits, note: readonly string[]): "same" | "approximate" | "other" => {
  const { food, words } = alias
  const covered = statesOf(words)
  const unstated = statesOf(note).filter((state) => !covered.some((other) => sameFoodWord(state, other)))
  const dried = unstated.filter((state) => driedWord.test(state))
  const cooked = unstated.filter((state) => !driedWord.test(state))
  // "Rice, boiled" is not the dry rice its name alone would be.
  if (cooked.length > 0 && food.dry === true) {
    return "other"
  }
  // Drying takes the water out and multiplies the figures, which only a pinch of a herb survives.
  const driedNow = dried.length > 0 && food.dry !== true && !traits.dried
  if (driedNow && food.negligible !== true) {
    return "other"
  }
  if (traits.byPercentage && note.some((word) => percentage.test(word) && !words.includes(word))) {
    return "other"
  }
  return driedNow || cooked.length > 0 ? "approximate" : "same"
}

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
  const traits = new Map(foods.map((food) => [food.id, traitsOf(food)]))
  const found = new Map<string, Option.Option<Alias>>()
  const find = (words: readonly string[]): Option.Option<Alias> => {
    const key = words.join(" ")
    const known = found.get(key)
    if (known !== undefined) {
      return known
    }
    const match = (these: readonly string[]) => named(byInitials.get(initials(these)) ?? [], these)
    // The whole name first, so that "fresh yeast" is not read as the dry "yeast".
    const alias = Option.orElse(match(words), () => match(words.filter((word) => !isFiller(word))))
    found.set(key, alias)
    return alias
  }
  return ({ name, note }) => {
    const words = allWords(name)
    // The note may name the food ("молоко", "кокосове"), so the two together come first.
    const together = (note === undefined ? [] : noteParts(note)).reduce(
      (alias, part) => Option.orElse(alias, () => find([...words, ...part])),
      Option.none<Alias>()
    )
    return Option.flatMap(
      Option.orElse(together, () => find(words)),
      (alias) => {
        const { food, assumed } = alias
        const known = traits.get(food.id) ?? traitsOf(food)
        const verdict = suits(alias, known, note === undefined ? [] : allWords(note))
        if (verdict === "other") {
          return Option.none()
        }
        return Option.some({
          food,
          assumed: assumed || verdict === "approximate",
          edibleShare: isBoneless(`${name} ${note ?? ""}`) ? Option.none() : Option.fromUndefinedOr(food.edibleShare),
          borrowed: { piece: false, ml: false }
        })
      }
    )
  }
}

/** The reviewed foods shipped with the app (docs/food-data.md). */
export const referenceList: readonly Food[] = Schema.decodeUnknownSync(Schema.Array(Food))(table)

export const referenceFoods = foodLookup(referenceList)
