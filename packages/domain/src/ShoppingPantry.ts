import { Option, Schema } from "effect"
import type { PantryItemId, ShoppingListItemId } from "./Ids.ts"
import { toKitchenAmount } from "./Measure.ts"
import {
  matchNeed,
  matchStock,
  PantryName,
  PantryStock,
  type PantryItem,
  type PantryPlace,
  type PantryStockInput
} from "./Pantry.ts"
import { PositiveQuantity } from "./Quantity.ts"
import type { Ingredient } from "./Recipe.ts"
import {
  aggregateShoppingList,
  isAtHome,
  mergeShoppingList,
  needsBesideOwn,
  type PlannedLine,
  type ShoppingListItem,
  type ShoppingNeed
} from "./Shopping.ts"
import { clipText } from "./Text.ts"

// Where the ShoppingList and cooking meet the Pantry. Only a clear match counts by itself.

/** Amounts are counted in whole thousandths, so that shares of one item add up exactly. */
const inThousandths = (quantity: number): number => Math.round(quantity * 1000)

const quantityOf = (thousandths: number): PositiveQuantity => PositiveQuantity.make(thousandths / 1000)

const heldBy = (item: PantryItem): number =>
  item.stock._tag === "Measured" ? inThousandths(item.stock.amount.quantity) : 0

/** Whether an item has any of the food: an amount, or a staple on hand. */
const isThere = (item: PantryItem): boolean => item.stock._tag === "Measured" || item.stock.level === "onHand"

/**
 * What the Pantry covers of each need. An amount at home is shared out between the lines in order,
 * so one item is never counted twice. A staple on hand covers any amount. Where nothing clearly
 * matches, the first item that may be the same food is named, once.
 */
export const coverFromPantry = (
  needs: readonly ShoppingNeed[],
  pantry: readonly PantryItem[]
): readonly PlannedLine[] => {
  const left = new Map<PantryItemId, number>(pantry.map((item) => [item.id, heldBy(item)]))
  const hinted = new Set<PantryItemId>()

  /** Takes up to `wanted` thousandths out of the items, and says how much it got. */
  const take = (items: readonly PantryItem[], wanted: number): number => {
    let got = 0
    for (const item of items) {
      const share = Math.min(wanted - got, left.get(item.id) ?? 0)
      left.set(item.id, (left.get(item.id) ?? 0) - share)
      got += share
    }
    return got
  }

  const hint = (need: ShoppingNeed): PlannedLine => {
    const item = pantry.find(
      (candidate) =>
        matchNeed(need, candidate) === "maybe" &&
        !hinted.has(candidate.id) &&
        (candidate.stock._tag === "Staple" ? candidate.stock.level === "onHand" : (left.get(candidate.id) ?? 0) > 0)
    )
    if (item === undefined) {
      return need
    }
    hinted.add(item.id)
    const amount =
      item.stock._tag === "Measured"
        ? Option.some({ quantity: item.stock.amount.quantity, unit: item.stock.amount.unit })
        : Option.none()
    return { ...need, home: { _tag: "Maybe", name: item.name, amount, accepted: false } }
  }

  const cover = (need: ShoppingNeed): PlannedLine => {
    const clear = pantry.filter((item) => matchNeed(need, item) === "clear" && isThere(item))
    const covered: PlannedLine = { ...need, home: { _tag: "Covered" } }
    if (clear.some((item) => item.stock._tag === "Staple")) {
      return covered
    }
    if (Option.isNone(need.amount)) {
      return clear.length > 0 ? covered : hint(need)
    }
    const { quantity, unit } = need.amount.value
    // Rounded up, so that what is at home and what is bought never fall short of the need.
    const wanted = Math.ceil(quantity * 1000 - 1e-6)
    const atHome = take(clear, wanted)
    if (atHome === 0) {
      return hint(need)
    }
    if (atHome >= wanted) {
      return covered
    }
    return {
      name: need.name,
      amount: Option.some({ quantity: quantityOf(wanted - atHome), unit }),
      home: { _tag: "Part", atHome: { quantity: quantityOf(atHome), unit } }
    }
  }

  return needs.map(cover)
}

/**
 * The ShoppingList the app and the chef generate: what the plan needs, less what is at home, over
 * the list there was. `freshIds` supplies an id for each need.
 */
export const listFromPlan = (
  current: readonly ShoppingListItem[],
  needs: readonly ShoppingNeed[],
  pantry: readonly PantryItem[],
  freshIds: readonly ShoppingListItemId[]
): readonly ShoppingListItem[] =>
  mergeShoppingList(current, coverFromPantry(needsBesideOwn(current, needs), pantry), freshIds)

/** Whether a line was bought and can still go into the Pantry. */
export const isBought = (line: ShoppingListItem): boolean =>
  line.checked && line.addedToPantry === undefined && !isAtHome(line)

/** One bought line as it would go into the Pantry. */
export interface BoughtProposal {
  readonly itemId: ShoppingListItemId
  readonly name: string
  readonly stock: PantryStockInput
  readonly place: PantryPlace
  /** Whether it goes into an item that is there, whose place then stays. */
  readonly joins: boolean
}

/** A line's name as the Pantry can keep it. */
export const pantryNameOf = (name: string): Option.Option<string> =>
  Schema.decodeUnknownOption(PantryName)(clipText(name, 200, { measure: "utf16" }))

const onHand = { _tag: "Staple", level: "onHand" } as const

/** A measured stock in the Pantry's units, as matching needs it. */
const measuredAs = (stock: PantryStockInput): Option.Option<PantryStock> =>
  stock._tag === "Staple" ? Option.none() : Schema.decodeUnknownOption(PantryStock)(stock)

/**
 * The bought lines as they would go into the Pantry. A line without an amount, one whose spoons or
 * cups cannot be weighed, and one the Pantry keeps as a staple become a staple on hand.
 */
export const boughtProposals = (
  lines: readonly ShoppingListItem[],
  pantry: readonly PantryItem[]
): readonly BoughtProposal[] =>
  lines.filter(isBought).flatMap((line) =>
    Option.toArray(
      Option.map(pantryNameOf(line.name), (name): BoughtProposal => {
        const measured = Option.map(
          Option.flatMap(line.amount, (amount) => toKitchenAmount(amount, name)),
          (amount): PantryStockInput => ({ _tag: "Measured", amount })
        )
        const staple = pantry.find((item) => item.stock._tag === "Staple" && matchStock(name, onHand, item) === "clear")
        const stock = staple === undefined ? Option.getOrElse(measured, () => onHand) : onHand
        const match =
          staple ??
          pantry.find((item) => Option.exists(measuredAs(stock), (as) => matchStock(name, as, item) === "clear"))
        return {
          itemId: line.id,
          name,
          stock,
          place: match?.place ?? (stock._tag === "Staple" ? "spices" : "pantry"),
          joins: match !== undefined
        }
      })
    )
  )

/** One item cooking may have used. */
export interface UsedFromPantry {
  readonly item: PantryItem
  readonly match: "clear" | "maybe"
  /** In the item's own unit; none when the Recipe measures the food another way. */
  readonly quantity: Option.Option<PositiveQuantity>
}

/**
 * What cooking these ingredients, at the servings cooked, may have taken out of the Pantry. Staples
 * and ingredients without an amount change nothing. Nothing is offered without a clear match.
 */
export const usedInCooking = (
  ingredients: readonly Ingredient[],
  pantry: readonly PantryItem[]
): readonly UsedFromPantry[] => {
  const used = new Map<PantryItemId, { item: PantryItem; match: "clear" | "maybe"; thousandths: number }>()
  const needs = aggregateShoppingList(ingredients).flatMap((need) =>
    Option.toArray(Option.map(need.amount, (amount) => ({ need, amount })))
  )
  const unmatched: typeof needs = []

  for (const { need, amount } of needs) {
    const clear = pantry.filter((item) => matchNeed(need, item) === "clear")
    const measured = clear.filter((item) => item.stock._tag === "Measured")
    let wanted = inThousandths(amount.quantity)
    for (const [index, item] of measured.entries()) {
      const before = used.get(item.id)?.thousandths ?? 0
      // The last item of the food takes what is left, even beyond what it holds.
      const room = index === measured.length - 1 ? wanted : Math.max(0, heldBy(item) - before)
      const share = Math.min(wanted, room)
      if (share > 0) {
        used.set(item.id, { item, match: "clear", thousandths: before + share })
        wanted -= share
      }
    }
    if (clear.length === 0) {
      unmatched.push({ need, amount })
    }
  }
  if (used.size === 0) {
    return []
  }

  for (const { need, amount } of unmatched) {
    const item = pantry.find(
      (candidate) =>
        candidate.stock._tag === "Measured" && !used.has(candidate.id) && matchNeed(need, candidate) === "maybe"
    )
    if (item?.stock._tag === "Measured") {
      const sameUnit = item.stock.amount.unit === amount.unit
      used.set(item.id, { item, match: "maybe", thousandths: sameUnit ? inThousandths(amount.quantity) : 0 })
    }
  }

  return [...used.values()].map(({ item, match, thousandths }) => ({
    item,
    match,
    quantity: thousandths > 0 ? Option.some(quantityOf(thousandths)) : Option.none()
  }))
}
