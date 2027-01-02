import {
  ingredientKey,
  isKitchenUnit,
  toKitchenAmount,
  Amount,
  maxStepReasons,
  type RecipeContent,
  ShortText,
  stepWords,
  type StepUse,
  type Unit
} from "@refood/domain"
import { Option, Predicate, Schema } from "effect"

// What a model writes a little differently from the schema, but whose meaning our own rules settle,
// is put right here instead of being asked for again (docs/ARCHITECTURE.md, "Cards and
// suggestions"). Nothing here guesses at what a dish needs: what cannot be settled is left for the
// schema and the chef's standard to refuse.

/** Keys a Recipe may leave out, where a null or an empty text means the same. */
const optionalKeys = new Set(["note", "group", "optional", "substitutes", "heat", "why", "tips", "unit", "quantity"])
const numberKeys = new Set(["servings", "quantity", "minutes", "prepMinutes", "cookMinutes", "totalMinutes", "celsius"])
const numeral = /^\d+(?:[.,]\d+)?$/u

/** Texts trimmed, numbers written as text read, and empty optional values left out. */
export const tidied = (value: unknown, key = ""): unknown => {
  if (typeof value === "string") {
    const text = value.trim()
    return numberKeys.has(key) && numeral.test(text) ? Number(text.replace(",", ".")) : text
  }
  if (Array.isArray(value)) {
    return value.map((item) => tidied(item, key))
  }
  if (!Predicate.isObject(value)) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, item]) => {
      const next = tidied(item, name)
      return optionalKeys.has(name) && (next === null || next === "") ? [] : [[name, next]]
    })
  )
}

/** A step's entry for an ingredient, when it is a bare name or names it under `name`. */
const used = (entry: unknown): unknown => {
  if (typeof entry === "string") {
    return { ingredient: entry }
  }
  if (
    !Predicate.isObject(entry) ||
    Predicate.hasProperty(entry, "ingredient") ||
    !Predicate.hasProperty(entry, "name")
  ) {
    return entry
  }
  const { name, ...rest } = entry
  return { ...rest, ingredient: name }
}

/** A step whose ingredients are written under `ingredients`, or as `used` reads them, under `uses`. */
const stepWithUses = (step: unknown): unknown => {
  if (!Predicate.isObject(step)) {
    return step
  }
  const own = Predicate.hasProperty(step, "uses") && Array.isArray(step.uses) ? step.uses : []
  const other = Predicate.hasProperty(step, "ingredients") && Array.isArray(step.ingredients) ? step.ingredients : []
  const uses = own.length > 0 ? own : other
  return uses.length === 0 ? step : { ...step, uses: uses.map(used) }
}

/** The arguments of a suggestion with every step's ingredients under `uses`. */
export const withStepUses = (value: unknown): unknown =>
  Predicate.isObject(value) && Predicate.hasProperty(value, "steps") && Array.isArray(value.steps)
    ? { ...value, steps: value.steps.map(stepWithUses) }
    : value

/** A unit as a model may write it, and how many of a kitchen unit one of it is. */
const spellings: readonly (readonly [Unit, number, readonly string[]])[] = [
  ["g", 1, ["g", "gr", "gram", "grams", "г", "гр", "грам", "грами", "грамів"]],
  ["kg", 1, ["kg", "kilogram", "kilograms", "кг"]],
  ["ml", 1, ["ml", "milliliter", "milliliters", "millilitre", "millilitres", "мл"]],
  ["l", 1, ["l", "liter", "liters", "litre", "litres", "л"]],
  ["tsp", 1, ["tsp", "teaspoon", "teaspoons", "ч. л", "ч.л"]],
  ["tbsp", 1, ["tbsp", "tablespoon", "tablespoons", "ст. л", "ст.л"]],
  ["cup", 1, ["cup", "cups"]],
  ["glass", 1, ["glass", "glasses", "склянка", "склянки", "склянок"]],
  // A pinch is half a gram.
  ["g", 0.5, ["pinch", "pinches", "щіпка", "щіпки", "щіпок", "дрібка", "дрібки", "дрібок"]],
  [
    "piece",
    1,
    [
      ...["piece", "pieces", "pc", "pcs", "whole", "clove", "cloves", "slice", "slices", "leaf", "leaves"],
      ...["sprig", "sprigs", "шт", "штука", "штуки", "штук", "зубчик", "зубчики", "зубчиків"],
      ...["скибка", "скибки", "скибок", "листок", "листки", "листків", "гілочка", "гілочки", "гілочок"]
    ]
  ]
]

const units = new Map(
  spellings.flatMap(([unit, factor, words]) => words.map((word) => [word, { unit, factor }] as const))
)

const rounded = (value: number): number => Math.round(value * 1000) / 1000

const decodeAmount = Schema.decodeUnknownOption(Amount)

export interface Measured {
  readonly quantity: number
  readonly unit: string
}

/** The amount in pieces, grams or millilitres, when the unit rule settles it. Else as written. */
export const inKitchenUnit = (name: string, { quantity, unit }: Measured): Measured => {
  const spelled = units.get(unit.toLowerCase().replace(/\.$/u, ""))
  if (spelled === undefined) {
    return { quantity, unit }
  }
  const converted = Option.flatMap(
    decodeAmount({ quantity: quantity * spelled.factor, unit: spelled.unit }),
    (amount) => toKitchenAmount(amount, name)
  )
  return Option.match(converted, {
    // Nothing to convert, or a spoon of something whose density is unknown.
    onNone: () => ({ quantity, unit: isKitchenUnit(spelled.unit) ? spelled.unit : unit }),
    onSome: (amount) => ({ quantity: rounded(amount.quantity), unit: amount.unit })
  })
}

const water = /^(?:(?:cold|hot|boiling) )?water$|^(?:(?:холодна|гаряча|кип'ячена) )?вода$|^окріп$/u

/** Water a step pours in without listing it. */
export const isWater = (name: string): boolean => water.test(ingredientKey(name).replace(/[’ʼ]/gu, "'"))

/**
 * How far a list may sit from what its steps add up to and still be settled by the steps: a tenth,
 * or for a small amount up to 1 g or ml and never more than a quarter of it. Pieces are exact.
 */
const slack = (listed: number, unit: string): number =>
  unit === "piece" ? 0 : Math.max(listed * 0.1, Math.min(1, listed * 0.25))

export interface Settled {
  /** The amount for the list. */
  readonly total: number | undefined
  /** The amount at each step that uses the ingredient. */
  readonly uses: readonly (number | undefined)[]
  /** Whether every use after the first only names again what the first one put in. */
  readonly repeats: boolean
}

/**
 * Makes a list and its steps agree, where only one reading is possible: a step left without an
 * amount gets what the others leave over, a list without one gets what the steps add up to, and a
 * list a rounding away from its steps takes their sum.
 */
export const settled = (listed: number | undefined, unit: string, uses: readonly (number | undefined)[]): Settled => {
  const total = listed !== undefined && listed > 0 ? listed : undefined
  const stated = uses.map((use) => (use !== undefined && use > 0 ? use : undefined))
  const missing = stated.filter((use) => use === undefined).length
  const sum = rounded(stated.reduce<number>((all, use) => all + (use ?? 0), 0))
  if (uses.length === 0) {
    return { total, uses, repeats: false }
  }
  // Eggs beaten in one step and poured in the next, both times with the list's whole amount.
  if (total !== undefined && stated.length > 1 && stated.every((use) => use === total)) {
    return { total, uses: stated.slice(0, 1), repeats: true }
  }
  if (missing === 1 && total !== undefined && total > sum) {
    return { total, uses: stated.map((use) => use ?? rounded(total - sum)), repeats: false }
  }
  if (missing > 0) {
    return { total, uses: stated, repeats: false }
  }
  return total === undefined || Math.abs(total - sum) <= slack(total, unit)
    ? { total: sum, uses: stated, repeats: false }
    : { total, uses: stated, repeats: false }
}

/** A Recipe as far as these repairs read it. */
type Method = Pick<RecipeContent, "locale" | "ingredients" | "steps">

/** Words that make a mention only a part of its ingredient, so the amount is not known. */
const partWords =
  /^(?:half|halves|rest|remaining|remainder|some|part|portion|половин\p{L}*|решт\p{L}*|залишок|залишк\p{L}*|частин\p{L}*|трохи)$/u

const wordsOf = (text: string): readonly string[] =>
  text
    .toLowerCase()
    .replace(/[’ʼ`]/gu, "'")
    .match(/[\p{L}'-]+/gu) ?? []

/** Ukrainian endings, after the stem: a case or the number of a noun, or an adjective's. */
const ukEnding = /^[аеєиіїоуюяьймвхг]{0,3}$/u

/**
 * Whether a sentence's word is a name's word as a cook writes it: the same word, in English its
 * plural or singular, in Ukrainian another ending on a stem of at least three letters.
 */
const sameWord = (locale: string, named: string, written: string): boolean => {
  if (named === written) {
    return true
  }
  if (locale === "uk") {
    const stem = named.replace(/[аеєиіїоуюяьй]{1,2}$/u, "")
    return stem.length >= 3 && written.startsWith(stem) && ukEnding.test(written.slice(stem.length))
  }
  const plural = (one: string, more: string) =>
    more === `${one}s` || more === `${one}es` || (one.endsWith("y") && more === `${one.slice(0, -1)}ies`)
  return plural(named, written) || plural(written, named)
}

/** Where a name stands in a sentence's words, as the positions of its first and its last word. */
const standsAt = (locale: string, name: readonly string[], words: readonly string[]) =>
  words.flatMap((_, start) =>
    name.length > 0 && name.every((word, at) => sameWord(locale, word, words[start + at] ?? ""))
      ? [{ start, end: start + name.length - 1 }]
      : []
  )

/**
 * The content with a use added for each ingredient that no step uses but the plain words of exactly
 * one step name, with its whole listed amount. A name read inside a longer listed name ("butter"
 * in "peanut butter") does not count, nor one that follows words for a part of it ("half the
 * butter"), nor an optional one: those stay for the chef's standard to refuse or allow.
 */
export const usesNamedInSteps = <C extends Method>(content: C): C => {
  const used = new Set(content.steps.flatMap((step) => (step.uses ?? []).map((use) => use.ingredient)))
  const names = content.ingredients.map((ingredient) => wordsOf(ingredient.name))
  const stepWords = content.steps.map((step) => wordsOf(step.text.replace(/\{\{[^{}]*\}\}/gu, " ")))
  const found = stepWords.map((words) => names.map((name) => standsAt(content.locale, name, words)))
  const added = content.steps.map((): StepUse[] => [])
  for (const [index, ingredient] of content.ingredients.entries()) {
    if (used.has(index) || ingredient.optional === true || Option.isNone(ingredient.amount)) {
      continue
    }
    const naming = found.flatMap((inStep, step) => {
      const own = (inStep[index] ?? []).filter(
        ({ start, end }) =>
          !inStep.some(
            (others, other) =>
              other !== index &&
              (names[other]?.length ?? 0) > (names[index]?.length ?? 0) &&
              others.some((longer) => longer.start <= start && longer.end >= end)
          )
      )
      return own.length === 0 ? [] : [{ step, own }]
    })
    const [only, ...more] = naming
    const words = only === undefined ? [] : (stepWords[only.step] ?? [])
    const partly = only?.own.some(({ start }) =>
      words.slice(Math.max(0, start - 3), start).some((word) => partWords.test(word))
    )
    if (only !== undefined && more.length === 0 && partly !== true) {
      added[only.step]?.push({ ingredient: index, amount: ingredient.amount.value })
    }
  }
  if (added.every((uses) => uses.length === 0)) {
    return content
  }
  const steps = content.steps.map((step, index) => {
    const more = added[index] ?? []
    return more.length === 0 ? step : { ...step, uses: [...(step.uses ?? []), ...more] }
  })
  return { ...content, steps }
}

/**
 * The content with an ingredient that exactly one step uses given the list's amount at that step,
 * when the two differ in the same unit: the list is what is shopped for and the card shows. Not when
 * the step's words take only a part of it, since then the list may mean more than goes in there.
 */
export const soleUsesSettled = <C extends Method>(content: C): C => {
  const steps = content.steps.map((step) => {
    const uses = (step.uses ?? []).map((use) => {
      const listed = content.ingredients[use.ingredient]?.amount ?? Option.none()
      const sole =
        content.steps.flatMap((other) => other.uses ?? []).filter((other) => other.ingredient === use.ingredient)
          .length === 1
      const partly = wordsOf(step.text).some((word) => partWords.test(word))
      if (
        !sole ||
        partly ||
        Option.isNone(listed) ||
        use.amount?.unit !== listed.value.unit ||
        use.amount.quantity === listed.value.quantity
      ) {
        return use
      }
      return { ...use, amount: listed.value }
    })
    return uses.every((use, index) => use === step.uses?.[index]) ? step : { ...step, uses }
  })
  return steps.every((step, index) => step === content.steps[index]) ? content : { ...content, steps }
}

const wordsIn = (text: string): readonly string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

const decodeReason = Schema.decodeUnknownOption(ShortText)

/** What a step's sentence reads as, without the marks of its references. */
const plain = (text: string): string => stepWords({ text, timerSeconds: Option.none() })

/**
 * The reason each step of a draft keeps, by position: a short sentence that says more than the step
 * itself, on the first steps that have one. A reason is only an aside, so one that does not fit is
 * dropped rather than asked for again.
 */
export const keptReasons = (
  steps: readonly {
    readonly title: string
    readonly text: string
    readonly doneWhen: string
    readonly why?: unknown
  }[]
): readonly Option.Option<string>[] => {
  let kept = 0
  return steps.map(({ doneWhen, text, title, why }) => {
    const reason = typeof why === "string" ? decodeReason(plain(why).trim()) : Option.none<string>()
    const said = new Set(wordsIn(plain(`${title} ${text} ${doneWhen}`)))
    const news = Option.filter(reason, (given) => wordsIn(given).some((word) => !said.has(word)))
    if (Option.isNone(news) || kept === maxStepReasons) {
      return Option.none()
    }
    kept += 1
    return news
  })
}
