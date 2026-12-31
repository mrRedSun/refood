import { ingredientKey, isKitchenUnit, toKitchenAmount, Amount, type Unit } from "@refood/domain"
import { Option, Predicate, Schema } from "effect"

// What a model writes a little differently from the schema, but whose meaning our own rules settle,
// is put right here instead of being asked for again (docs/ARCHITECTURE.md, "Cards and
// suggestions"). Nothing here guesses at what a dish needs: what cannot be settled is left for the
// schema and the chef's standard to refuse.

/** Keys a Recipe may leave out, where a null or an empty text means the same. */
const optionalKeys = new Set(["note", "group", "optional", "substitutes", "heat", "tips", "unit", "quantity"])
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
