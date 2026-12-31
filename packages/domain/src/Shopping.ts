import { Option, Schema } from "effect"
import { ShoppingListItemId } from "./Ids.ts"
import { inKitchenUnits } from "./Measure.ts"
import { dimensionOf, type Dimension, PositiveQuantity, toBase, Unit } from "./Quantity.ts"
import type { Ingredient } from "./Recipe.ts"

/** A derived amount: a sum or a scaled quantity, which may fall outside what a Member can type. */
const DerivedAmount = Schema.Struct({ quantity: PositiveQuantity, unit: Unit })

/**
 * One ingredient to buy: its name with the total amount needed, in the base unit of its dimension.
 * `amount` is none for lines that came without an amount ("salt to taste").
 */
export const ShoppingNeed = Schema.Struct({
  name: Schema.NonEmptyString,
  amount: Schema.OptionFromNullOr(DerivedAmount)
})
export type ShoppingNeed = typeof ShoppingNeed.Type

/**
 * One line of a stored ShoppingList. `checked` means it needs no buying, being in the basket or
 * already in the pantry. `source` says whether the plan still owns the line: a Member who adds or
 * edits one takes it over, and regenerating the list leaves it alone.
 */
export const ShoppingListItem = Schema.Struct({
  id: ShoppingListItemId,
  ...ShoppingNeed.fields,
  checked: Schema.Boolean,
  source: Schema.Literals(["plan", "member"])
})
export type ShoppingListItem = typeof ShoppingListItem.Type

/** The key two ingredient lines are merged under: the same name in any case, spacing or Unicode form. */
export const ingredientKey = (name: string): string => name.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase()

/**
 * Adds up ingredient lines from several Recipes into a ShoppingList, in pieces, grams and
 * millilitres (`inKitchenUnits`). Lines merge when their names match and their amounts measure the
 * same thing; "2 lemons" and "30 ml lemon" stay two lines. A line without an amount ("salt to taste") is its
 * own item, beside any line of the same ingredient that has one. Items keep the order in which
 * they first appear.
 */
export const aggregateShoppingList = (lines: readonly Ingredient[]): readonly ShoppingNeed[] => {
  const items = new Map<string, { name: string; quantity: number; dimension: Option.Option<Dimension> }>()
  for (const line of lines) {
    const base = Option.map(inKitchenUnits(line).amount, toBase)
    const dimension = Option.map(base, (amount) => dimensionOf(amount.unit))
    const key = `${ingredientKey(line.name)}|${Option.getOrElse(dimension, () => "none")}`
    const existing = items.get(key)
    const quantity = Option.match(base, { onNone: () => 0, onSome: (amount) => amount.quantity })
    if (existing === undefined) {
      items.set(key, { name: line.name.trim(), quantity, dimension })
    } else {
      existing.quantity += quantity
    }
  }
  return Array.from(items.values(), (item) => ({
    name: item.name,
    amount: Option.map(item.dimension, (dimension) => ({
      quantity: PositiveQuantity.make(item.quantity),
      unit: dimension === "mass" ? "g" : dimension === "volume" ? "ml" : "piece"
    }))
  }))
}

const needKey = (need: ShoppingNeed): string =>
  `${ingredientKey(need.name)}|${Option.match(need.amount, { onNone: () => "none", onSome: ({ unit }) => dimensionOf(unit) })}`

const quantityOf = (need: ShoppingNeed): number =>
  Option.match(need.amount, { onNone: () => 0, onSome: ({ quantity }) => quantity })

/**
 * A ShoppingList regenerated from what the plan needs now. Members' own lines stay as they are, and
 * cover the plan's line of the same ingredient. A plan line keeps its id, and stays ticked unless
 * more of it is needed than before. `freshIds` supplies an id for each need that is new.
 */
export const mergeShoppingList = (
  current: readonly ShoppingListItem[],
  needs: readonly ShoppingNeed[],
  freshIds: readonly ShoppingListItemId[]
): readonly ShoppingListItem[] => {
  const own = current.filter((item) => item.source === "member")
  const covered = new Set(own.map(needKey))
  const planned = new Map(current.filter((item) => item.source === "plan").map((item) => [needKey(item), item]))
  const spare = [...freshIds]
  const fromPlan = needs
    .filter((need) => !covered.has(needKey(need)))
    .flatMap((need): ShoppingListItem[] => {
      const before = planned.get(needKey(need))
      const id = before?.id ?? spare.shift()
      if (id === undefined) {
        return []
      }
      const checked = before !== undefined && before.checked && quantityOf(need) <= quantityOf(before)
      return [{ id, name: need.name, amount: need.amount, checked, source: "plan" }]
    })
  return [...fromPlan, ...own]
}
