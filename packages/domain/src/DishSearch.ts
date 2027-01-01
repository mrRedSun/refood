import { Option, Schema } from "effect"
import type { PhotoCandidate } from "./Photo.ts"

/** What a dish is searched by, and which found photos fit it. Pure. */

const maxName = 60

/** A short common name of a dish in one language, such as "fried rice". */
export const DishName = Schema.String.check(
  Schema.isMaxLength(maxName),
  // One line with a letter in it.
  Schema.isPattern(/^[^\p{Cc}]*\p{L}[^\p{Cc}]*$/u)
)

/** The most names a dish has besides its exact one. */
const mostPlainer = 2

/** The dish a photo is looked for: its title, and the plain names the chef gave for it. */
export const Dish = Schema.Struct({
  title: Schema.String,
  en: Schema.optionalKey(DishName),
  uk: Schema.optionalKey(DishName),
  /**
   * Plainer English names, the closest first, each looked by only when the names before it have no
   * fitting photo.
   */
  plainer: Schema.optionalKey(Schema.NonEmptyArray(DishName).check(Schema.isMaxLength(mostPlainer)))
})
export type Dish = typeof Dish.Type

const GivenNames = Schema.Struct({
  en: Schema.optional(Schema.Unknown),
  uk: Schema.optional(Schema.Unknown),
  plainer: Schema.optional(Schema.Unknown)
})
const decodeGiven = Schema.decodeUnknownOption(GivenNames)
const decodeName = Schema.decodeUnknownOption(DishName)

const cyrillic = /\p{Script=Cyrillic}/u

const plainName = (value: unknown, isCyrillic: boolean): Option.Option<string> =>
  Option.filter(
    decodeName(typeof value === "string" ? value.trim() : value),
    (name) => cyrillic.test(name) === isCyrillic
  )

export type SearchLanguage = "en" | "uk"

export interface SearchName {
  readonly language: SearchLanguage
  readonly text: string
}

/**
 * The names to search by: the one in the language of the title first, then the plain name in the
 * other language when the chef gave one. A missing plain name in the title's language is the title.
 */
export const searchNames = (dish: Dish): readonly [SearchName, ...SearchName[]] => {
  const language = cyrillic.test(dish.title) ? "uk" : "en"
  const other = language === "uk" ? "en" : "uk"
  const own: SearchName = { language, text: dish[language] ?? dish.title }
  const also = dish[other]
  return also === undefined ? [own] : [own, { language: other, text: also }]
}

const ukrainianEnding = /(?:ами|ями|ого|ому|ими|ий|ій|ою|ею|єю|ем|єм|ом|их|ах|ях|ів|ей|а|я|и|і|у|ю|о|е|є|ь|й)$/u

/** A word without its plural or case ending, so that its forms compare equal. */
const stem = (word: string): string => {
  if (cyrillic.test(word)) {
    const short = word.replace(ukrainianEnding, "")
    return short.length < 2 ? word : short
  }
  if (word.endsWith("ies")) {
    return `${word.slice(0, -3)}y`
  }
  if (word.endsWith("oes")) {
    return word.slice(0, -2)
  }
  return word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word
}

/** Lower-case words, without apostrophes and Latin accents. A hyphenated word stays whole. */
const wordsOf = (text: string): readonly string[] =>
  text
    .normalize("NFD")
    .replace(/(?<=\p{Script=Latin})\p{M}+/gu, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/['’ʼ]/gu, "")
    .match(/\p{L}+(?:-\p{L}+)*/gu) ?? []

/** Words that join others and name nothing. */
const fillers = new Set([
  "a",
  "an",
  "and",
  "the",
  "of",
  "with",
  "in",
  "on",
  "for",
  "from",
  "та",
  "і",
  "й",
  "з",
  "із",
  "зі"
])

/** What follows one of these says how the dish is served or made, not what it is. */
const additions = new Set(["with", "without", "in", "on", "for", "from", "з", "із", "зі", "без", "в", "у", "на", "для"])

/** Words that name a whole kind of food: a photo found by one of them alone may show anything. */
const generic = new Set(
  [
    ...["soup", "salad", "pasta", "rice", "sauce", "bread", "meat", "fish", "chicken", "beef", "pork"],
    ...["porridge", "stew", "pie", "cake", "egg", "potato", "vegetable"],
    ...["суп", "салат", "паста", "рис", "соус", "хліб", "мясо", "риба", "курка", "яловичина", "свинина"],
    ...["каша", "рагу", "пиріг", "торт", "яйце", "картопля", "овочі"]
  ].map(stem)
)

/** A dish named after its sauce is often titled without the shape of its pasta: "Carbonara". */
const pastaShapes = new Set(["spaghetti", "penne", "pasta", "спагеті", "пенне", "паста"].map(stem))

/** A file named after any of these most likely shows something other than food. */
const notFood = new Set(
  [
    ...["church", "village", "map", "logo", "protest", "menu", "poster", "station", "school", "monument", "film"],
    ...["церква", "храм", "село", "карта", "меню", "памятник", "фільм", "фестиваль", "протест"]
  ].map(stem)
)

const stemsOf = (words: readonly string[]): readonly string[] => words.filter((word) => !fillers.has(word)).map(stem)

/** Words for what food is made of: a name of these alone names no dish, such as "fish fillet". */
const ingredientWords = new Set(
  [
    ...["meat", "fish", "chicken", "beef", "pork", "turkey", "salmon", "cod", "tuna", "shrimp", "tofu"],
    ...["fillet", "breast", "thigh", "mince", "egg", "potato", "vegetable", "mushroom", "cheese", "cottage"],
    ...["pasta", "rice", "buckwheat", "oat", "quinoa", "lentil", "chickpea", "bean"]
  ].map(stem)
)

/** Further words that alone name a kind of food, and too little to look for. */
const kinds = new Set(["pudding", "bowl", "dish"].map(stem))

const isBare = (name: string): boolean => {
  const words = stemsOf(wordsOf(name))
  const [only, ...more] = words
  return (
    (more.length === 0 && only !== undefined && (generic.has(only) || kinds.has(only))) ||
    words.every((w) => ingredientWords.has(w))
  )
}

/** The plainer names that can be used, in the order given, without repeats of each other or `exact`. */
const plainerNames = (value: unknown, exact: string | undefined): readonly string[] => {
  const seen = new Set(exact === undefined ? [] : [exact.toLowerCase()])
  return (Array.isArray(value) ? value : [])
    .flatMap((given: unknown) => Option.toArray(plainName(given, false)))
    .filter((name) => {
      const key = name.toLowerCase()
      const usable = !seen.has(key) && !isBare(name)
      seen.add(key)
      return usable
    })
    .slice(0, mostPlainer)
}

/**
 * A dish with whatever of the model's names can be used. A missing or odd name is left out, never
 * refused: the search then goes by the title.
 */
export const dishOf = (title: string, names: unknown): Dish => {
  const given = Option.getOrElse(decodeGiven(names), (): typeof GivenNames.Type => ({}))
  const en = plainName(given.en, false)
  const uk = plainName(given.uk, true)
  const [first, ...others] = plainerNames(given.plainer, Option.getOrUndefined(en))
  return {
    title,
    ...(Option.isSome(en) ? { en: en.value } : {}),
    ...(Option.isSome(uk) ? { uk: uk.value } : {}),
    ...(first === undefined ? {} : { plainer: [first, ...others] })
  }
}

interface Wanted {
  /** Every word of the name that names something. */
  readonly all: readonly string[]
  /** Those before "with", "in" and the like: the dish itself. */
  readonly core: readonly string[]
  /** The noun of the core. */
  readonly head: string
  /** The name's own words for what a photo must show: the core, or all of them. */
  readonly words: readonly string[]
  /** Those words as they are compared. */
  readonly shown: readonly string[]
}

const wantedOf = (name: string): Option.Option<Wanted> => {
  const words = wordsOf(name)
  const at = words.findIndex((word, index) => index > 0 && additions.has(word))
  const coreWords = (at === -1 ? words : words.slice(0, at)).filter((word) => !fillers.has(word))
  // English puts the noun last. So does Ukrainian, unless an adjective follows it.
  const head = coreWords.findLast((word) => !/(?:ий|ій)$/u.test(word)) ?? coreWords.at(-1)
  if (head === undefined) {
    return Option.none()
  }
  const all = stemsOf(words)
  const core = coreWords.map(stem)
  // A kind of food alone, as in "pasta with tuna", needs the rest of the name too.
  const whole = at === -1 || core.every((word) => generic.has(word))
  return Option.some({
    all,
    core,
    head: stem(head),
    words: whole ? words : words.slice(0, at),
    shown: whole ? all : core
  })
}

/**
 * The words to search a photo of a dish by, where a source weighs every word: those a file's name
 * has to hold to count, in lower case. A name with no word that names something is left as it is.
 */
export const searchWords = (name: string): string =>
  Option.match(wantedOf(name), {
    onNone: () => name,
    onSome: ({ words }) => words.join(" ")
  })

const includesAll = (whole: readonly string[], part: readonly string[]): boolean =>
  part.every((word) => whole.includes(word))

/** What Wikipedia adds in brackets to tell a dish from its namesakes, as in "Цезар (салат)". */
const foodQualifier = / \((dish|food|soup|salad|страва|суп|салат)\)$/iu

/**
 * Whether an encyclopedia article with this title is about the dish. The title may say nothing the
 * name does not, so "Fried egg" is not egg fried rice and a village in brackets is no food. It may
 * say less, if it still names the noun, two words where the dish has two, and more than a kind of
 * food.
 */
export const fittingArticle = (name: string, title: string): boolean => {
  const bare = title.replace(foodQualifier, "")
  if (/[(),:]/u.test(bare)) {
    return false
  }
  const qualifier = stemsOf(wordsOf(foodQualifier.exec(title)?.[1] ?? ""))
  return Option.match(wantedOf(name), {
    onNone: () => false,
    onSome: ({ all, core, head }) => {
      // The word in brackets counts where the name says it, as the "салат" of "салат цезар".
      const found = [...stemsOf(wordsOf(bare)), ...qualifier.filter((word) => all.includes(word))]
      if (found.length === 0 || !includesAll(all, found)) {
        return false
      }
      if (includesAll(found, all)) {
        return true
      }
      const saysEnough =
        new Set(found).size >= Math.min(2, core.length) ||
        core.every((word) => found.includes(word) || pastaShapes.has(word))
      return found.includes(head) && saysEnough && !(found.length === 1 && generic.has(head))
    }
  })
}

/** Whether a file's name says it shows the dish: it names the whole core, and nothing that is no food. */
const fittingFile = (name: string, file: string): boolean => {
  const found = stemsOf(wordsOf(file.replace(/\.[a-z]{3,4}$/iu, "")))
  return Option.match(wantedOf(name), {
    onNone: () => false,
    onSome: ({ all, shown }) =>
      !found.some((word) => notFood.has(word) && !all.includes(word)) && includesAll(found, shown)
  })
}

/**
 * The candidates that show the dish: first the lead images of its articles, then the files whose
 * name says so. A source that answers with something unrelated gives no photo rather than a wrong
 * one.
 */
export const fittingPhotos = (dish: Dish, candidates: readonly PhotoCandidate[]): readonly PhotoCandidate[] => {
  const names = searchNames(dish)
  return [
    ...candidates.filter((candidate) => candidate.articleLead === true),
    ...candidates.filter(
      (candidate) => candidate.articleLead !== true && names.some(({ text }) => fittingFile(text, candidate.title))
    )
  ]
}

/** Words of a file's name that say the food is not yet a dish. */
const unready = new Set(
  [
    ...["raw", "uncooked", "unbaked", "unprepared", "frozen", "dough", "batter", "ingredient"],
    ...["preparation", "preparing"]
  ].map(stem)
)

/**
 * Words of a file's name that say it shows a product's package rather than the food, as a recall
 * notice does. Seen live for breaded cod on 2027-01-01.
 */
const packaged = new Set(["package", "packaging", "box", "label", "product", "recall"].map(stem))

/**
 * The candidates that show the dish by one of its plainer names. Such a name is broad enough to find
 * raw food, dough and packages too, so those count only when the name says so.
 */
export const fittingPlainPhotos = (name: string, candidates: readonly PhotoCandidate[]): readonly PhotoCandidate[] => {
  const said = new Set(stemsOf(wordsOf(name)))
  return fittingPhotos({ title: name, en: name }, candidates).filter(
    ({ title }) => !stemsOf(wordsOf(title)).some((word) => (unready.has(word) || packaged.has(word)) && !said.has(word))
  )
}

/**
 * The same candidates, those already shown elsewhere last, so that two dishes do not look the same.
 * `used` holds the source pages of the photos shown.
 */
export const unusedFirst = (
  candidates: readonly PhotoCandidate[],
  used: ReadonlySet<string>
): readonly PhotoCandidate[] =>
  candidates.toSorted(
    (left, right) => Number(used.has(left.credit.sourceUrl)) - Number(used.has(right.credit.sourceUrl))
  )
