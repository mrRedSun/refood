import { Option } from "effect"
import type { SilpoProductId } from "./Cart.ts"
import { referenceFoods, referenceList, type Food } from "./Foods.ts"
import { sameFoodWord } from "./FoodWords.ts"
import type { PackSize } from "./Packs.ts"
import { matchNames, wordsOf, type PantryItem } from "./Pantry.ts"
import { type Amount, dimensionOf, PositiveQuantity, toBase } from "./Quantity.ts"
import type { LineHome, PlannedLine, ShoppingNeed } from "./Shopping.ts"
import { coverFromPantry } from "./ShoppingPantry.ts"

// A cart held against what a plan needs, less the Pantry. It is what keeps the chef from adding up
// and comparing in its head. Where something cannot be told, it says so and proposes nothing: a
// cart is never to be lowered below the need.

/** What Silpo says of a product in the cart. */
export interface CartProductFacts {
  readonly title: string
  /** A weighed product's quantity is in kilograms, any other's in packs or pieces; or not said. */
  readonly unit: "kg" | "pcs" | "unknown"
  readonly size: Option.Option<PackSize>
  /** The least the quantity of a weighed product changes by, in kilograms. */
  readonly step: Option.Option<number>
}

export interface CartProduct {
  readonly productId: SilpoProductId
  readonly quantity: number
  /** None for a line nothing has named. */
  readonly known: Option.Option<CartProductFacts>
}

export interface CartQuantityChange {
  readonly productId: SilpoProductId
  readonly from: number
  readonly to: number
}

export type CartVerdict =
  /** To buy, and nothing of it in the cart. */
  | { readonly _tag: "Missing"; readonly buy: readonly Amount[] }
  /** Less in the cart than is to buy: by how much, and one line raised to cover it. */
  | { readonly _tag: "Short"; readonly by: Amount; readonly add: CartQuantityChange }
  | { readonly _tag: "Enough" }
  /** More than is to buy by at least a pack or a step: the lines lowered, never below the need. */
  | { readonly _tag: "Surplus"; readonly lower: readonly CartQuantityChange[] }
  /** All at home, and none in the cart. */
  | { readonly _tag: "AtHome" }
  /** In the cart in a measure that cannot be compared with the plan's. */
  | { readonly _tag: "Unsure"; readonly buy: readonly Amount[] }

export interface ComparedFood {
  /** As the plan first names it. */
  readonly food: string
  /** All the plan needs of it, one amount per unit; empty for a food without an amount. */
  readonly need: readonly Amount[]
  readonly atHome: readonly Amount[]
  /** Counted as enough because the Pantry has it without saying how much. */
  readonly amountUnknown: boolean
  /** A Pantry item that may be the same food, and was not taken off. */
  readonly maybeAtHome: Option.Option<{ readonly name: string; readonly amount: ShoppingNeed["amount"] }>
  readonly inCart: readonly CartProduct[]
  readonly verdict: CartVerdict
}

export interface CartComparison {
  readonly foods: readonly ComparedFood[]
  /** Named products of the cart that are no food of the plan. Nothing is proposed for them. */
  readonly others: readonly CartProduct[]
  readonly unnamed: readonly CartProduct[]
}

/** Words that a shop or a Recipe adds and that leave the food the same. */
const natural = /(?<![\p{L}])(?:натуральний|натуральна|натуральне|natural)(?![\p{L}])/giu

const foodOf = (name: string): Option.Option<Food> =>
  Option.map(
    Option.orElse(referenceFoods({ name }), () => referenceFoods({ name: name.replace(natural, " ") })),
    (match) => match.food
  )

/** The names that are one food, under the first of them. */
interface Group {
  readonly name: string
  readonly food: Option.Option<Food>
  readonly names: string[]
  readonly needs: ShoppingNeed[]
}

const isGroupOf = (name: string): ((group: Group) => boolean) => {
  const food = foodOf(name)
  return (group) =>
    Option.match(food, {
      onNone: () => matchNames(group.name, name) === "same",
      onSome: ({ id }) => Option.exists(group.food, (other) => other.id === id)
    })
}

const grouped = (needs: readonly ShoppingNeed[]): readonly Group[] => {
  const groups: Group[] = []
  for (const need of needs) {
    const found = groups.find(isGroupOf(need.name))
    if (found === undefined) {
      groups.push({ name: need.name, food: foodOf(need.name), names: [need.name], needs: [need] })
    } else {
      found.names.push(need.name)
      found.needs.push(need)
    }
  }
  return groups
}

const round3 = (value: number): number => Number(value.toFixed(3))

const amountOf = (quantity: number, unit: Amount["unit"]): Amount => ({
  quantity: PositiveQuantity.make(round3(quantity)),
  unit
})

/** The amounts added up per unit. */
const summed = (amounts: readonly Amount[]): readonly Amount[] => {
  const sums = new Map<Amount["unit"], number>()
  for (const { quantity, unit } of amounts) {
    sums.set(unit, (sums.get(unit) ?? 0) + quantity)
  }
  return Array.from(sums, ([unit, quantity]) => amountOf(quantity, unit))
}

/** One line per unit a food is needed in. One without an amount counts only when it is all there is. */
const needLines = (group: Group): readonly ShoppingNeed[] => {
  const amounts = summed(group.needs.flatMap((need) => Option.toArray(need.amount)))
  return amounts.length === 0
    ? [{ name: group.name, amount: Option.none() }]
    : amounts.map((amount) => ({ name: group.name, amount: Option.some(amount) }))
}

// Which food of the plan a product is, by its title.

const titleWords = (title: string): readonly string[] => wordsOf(title.toLowerCase().replace(/(\d),(\d)/gu, "$1.$2"))

const namesOfFood = (food: Food): readonly string[] => [...food.en, ...food.uk, ...(food.assumed ?? [])]

/**
 * How many words of `name` the title has, when it has all of them and begins with one: a shop's
 * title begins with what the product is, so chocolate "with milk" is not milk.
 */
const titled = (words: readonly string[], name: string): number => {
  const wanted = titleWords(name)
  const [head = ""] = words
  const has = wanted.every((word) => words.some((other) => sameFoodWord(word, other)))
  return has && wanted.some((word) => sameFoodWord(word, head)) ? wanted.length : 0
}

/**
 * The group a title is of: the one with the most words of its name in it, among the plan's foods and
 * every food known, so that condensed milk is not taken for milk. Two foods left over are neither.
 */
const groupTitled = (groups: readonly Group[], title: string): Option.Option<Group> => {
  const words = titleWords(title)
  const known = new Set(groups.flatMap((group) => Option.toArray(Option.map(group.food, (food) => food.id))))
  const planned = groups.map((group) => ({
    group: Option.some(group),
    words: Math.max(
      0,
      ...[...group.names, ...Option.match(group.food, { onNone: () => [], onSome: namesOfFood })].map((name) =>
        titled(words, name)
      )
    )
  }))
  const unplanned = referenceList
    .filter((food) => !known.has(food.id))
    .map((food) => ({
      group: Option.none<Group>(),
      words: Math.max(0, ...namesOfFood(food).map((name) => titled(words, name)))
    }))
  const all = [...planned, ...unplanned]
  const most = Math.max(0, ...all.map((found) => found.words))
  const best = all.filter((found) => found.words === most)
  const [first] = best
  return most === 0 || best.length > 1 || first === undefined ? Option.none() : first.group
}

// How much a cart line holds, in the plan's measures.

/** How much one of a line's quantity is, or none for a product of unknown size. */
const perUnit = (facts: CartProductFacts): Option.Option<Amount> => {
  switch (facts.unit) {
    case "kg":
      return Option.some(amountOf(1000, "g"))
    case "pcs":
      return Option.map(facts.size, ({ quantity, unit }) => amountOf(quantity, unit))
    case "unknown":
      return Option.none()
  }
}

/** The amount in `unit` (g, ml or piece), or none when this food cannot be measured so. */
const measured = (amount: Amount, unit: Amount["unit"], food: Option.Option<Food>): Option.Option<number> => {
  const base = toBase(amount)
  const from = dimensionOf(base.unit)
  const to = dimensionOf(unit)
  if (from === to) return Option.some(base.quantity)
  // A millilitre is taken to weigh a gram where nothing better is known.
  const density = Option.getOrElse(
    Option.flatMap(food, (found) => Option.fromUndefinedOr(found.gramsPerMl)),
    () => 1
  )
  const piece = Option.flatMap(food, (found) => Option.fromUndefinedOr(found.gramsPerPiece))
  const grams =
    from === "mass"
      ? Option.some(base.quantity)
      : from === "volume"
        ? Option.some(base.quantity * density)
        : Option.map(piece, (each) => base.quantity * each)
  return Option.flatMap(grams, (weight) =>
    to === "mass"
      ? Option.some(weight)
      : to === "volume"
        ? Option.some(weight / density)
        : Option.map(piece, (each) => weight / each)
  )
}

const stepOf = (facts: CartProductFacts): number => (facts.unit === "kg" ? Option.getOrElse(facts.step, () => 0.1) : 1)

interface Held {
  readonly line: CartProduct
  readonly facts: CartProductFacts
}

/** Lines lowered, the last first, by as many whole packs or steps as the excess holds. */
const lowered = (
  held: readonly Held[],
  sizes: readonly number[],
  excess: number,
  all: boolean
): readonly CartQuantityChange[] => {
  let left = excess
  return held
    .map((entry, index) => ({ ...entry, size: sizes[index] ?? 0 }))
    .reverse()
    .flatMap(({ facts, line, size }) => {
      const step = stepOf(facts)
      const steps = Math.floor(left / (size * step) + 1e-6)
      const removed = all ? line.quantity : Math.min(line.quantity, round3(steps * step))
      if (removed <= 0) return []
      left -= removed * size
      return [{ productId: line.productId, from: line.quantity, to: round3(line.quantity - removed) }]
    })
    .reverse()
}

const verdictOf = (food: Option.Option<Food>, toBuy: readonly ShoppingNeed[], held: readonly Held[]): CartVerdict => {
  const amounts = toBuy.flatMap((need) => Option.toArray(need.amount))
  const [first] = held
  if (first === undefined) {
    return toBuy.length === 0 ? { _tag: "AtHome" } : { _tag: "Missing", buy: amounts }
  }
  if (toBuy.length === 0) {
    const lower = held.map(({ line }) => ({ productId: line.productId, from: line.quantity, to: 0 }))
    return { _tag: "Surplus", lower }
  }
  // "To taste": whatever is in the cart will do.
  if (amounts.length === 0) {
    return { _tag: "Enough" }
  }
  const perLine = held.map(({ facts }) => perUnit(facts))
  const unit = Option.getOrUndefined(Option.map(perLine[0] ?? Option.none(), (size) => size.unit))
  if (unit === undefined) {
    return { _tag: "Unsure", buy: amounts }
  }
  const sizes = perLine.map((size) => Option.flatMap(size, (amount) => measured(amount, unit, food)))
  const wanted = amounts.map((amount) => measured(amount, unit, food))
  if (sizes.some(Option.isNone) || wanted.some(Option.isNone)) {
    return { _tag: "Unsure", buy: amounts }
  }
  const each = sizes.map((size) => Option.getOrElse(size, () => 0))
  const have = held.reduce((sum, { line }, index) => sum + line.quantity * (each[index] ?? 0), 0)
  const needed = wanted.reduce((sum, amount) => sum + Option.getOrElse(amount, () => 0), 0)
  if (have < needed - 1e-6) {
    const step = stepOf(first.facts)
    const steps = Math.ceil((needed - have) / ((each[0] ?? 1) * step) - 1e-6)
    const { productId, quantity } = first.line
    return {
      _tag: "Short",
      by: amountOf(needed - have, unit),
      add: { productId, from: quantity, to: round3(quantity + steps * step) }
    }
  }
  const lower = lowered(held, each, have - needed, false)
  return lower.length === 0 ? { _tag: "Enough" } : { _tag: "Surplus", lower }
}

const atHomeOf = (need: ShoppingNeed, home: LineHome | undefined): readonly Amount[] => {
  switch (home?._tag) {
    case "Covered":
      return Option.toArray(need.amount)
    case "Part":
      return [home.atHome]
    case "Maybe":
    case undefined:
      return []
  }
}

const isCovered = (line: PlannedLine): boolean => line.home?._tag === "Covered"

/**
 * The cart against what the plan needs. `needs` is the plan's sum at its planned servings.
 * `says` is the caller's word on which food a product is, by the plan's name of it; an empty or
 * unknown name says it is none of them.
 */
export const compareCartWithPlan = (
  needs: readonly ShoppingNeed[],
  pantry: readonly PantryItem[],
  cart: readonly CartProduct[],
  says: ReadonlyMap<SilpoProductId, string> = new Map()
): CartComparison => {
  const groups = grouped(needs)
  // A Pantry item of a planned food goes by the plan's name, whatever it is called at home.
  const renamed = pantry.map((item) => {
    const group = groups.find(isGroupOf(item.name))
    return group === undefined ? item : { ...item, name: group.name }
  })
  const lines = groups.map(needLines)
  const covered = coverFromPantry(lines.flat(), renamed)

  const assigned = new Map<Group, Held[]>()
  const others: CartProduct[] = []
  const unnamed: CartProduct[] = []
  for (const line of cart) {
    const said = Option.fromUndefinedOr(says.get(line.productId))
    Option.match(line.known, {
      onNone: () => unnamed.push(line),
      onSome: (facts) => {
        const group = Option.match(said, {
          onNone: () => groupTitled(groups, facts.title),
          onSome: (name) => Option.fromUndefinedOr(groups.find(isGroupOf(name)))
        })
        return Option.match(group, {
          onNone: () => others.push(line),
          onSome: (found) => assigned.set(found, [...(assigned.get(found) ?? []), { line, facts }])
        })
      }
    })
  }

  let from = 0
  const foods = groups.map((group, index): ComparedFood => {
    const wanted = lines[index] ?? []
    const planned = covered.slice(from, from + wanted.length)
    from += wanted.length
    const held = assigned.get(group) ?? []
    const toBuy = planned.filter((line) => !isCovered(line))
    const hint = planned.flatMap((line) => (line.home?._tag === "Maybe" ? [line.home] : []))[0]
    return {
      food: group.name,
      need: wanted.flatMap((need) => Option.toArray(need.amount)),
      atHome: wanted.flatMap((need, at) => atHomeOf(need, planned[at]?.home)),
      amountUnknown: renamed.some(
        (item) => item.stock._tag === "Staple" && item.stock.level === "onHand" && item.name === group.name
      ),
      maybeAtHome: Option.map(Option.fromUndefinedOr(hint), ({ amount, name }) => ({ name, amount })),
      inCart: held.map(({ line }) => line),
      verdict: verdictOf(group.food, toBuy, held)
    }
  })

  return { foods, others, unnamed }
}
