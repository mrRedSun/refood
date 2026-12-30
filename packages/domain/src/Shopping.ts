import { Option, Schema } from "effect"
import { Amount, dimensionOf, type Dimension, PositiveQuantity, toBase } from "./Quantity.ts"
import type { Ingredient } from "./Recipe.ts"

/**
 * One line of a ShoppingList: an ingredient name with the total amount needed, in the base unit of
 * its dimension. `amount` is none for lines that came without an amount ("salt to taste").
 */
export const ShoppingListItem = Schema.Struct({
  name: Schema.NonEmptyString,
  amount: Schema.OptionFromNullOr(Amount)
})
export type ShoppingListItem = typeof ShoppingListItem.Type

/** The key two ingredient lines are merged under: the same name in any case, spacing or Unicode form. */
export const ingredientKey = (name: string): string => name.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase()

/**
 * Adds up ingredient lines from several Recipes into a ShoppingList. Lines merge when their names
 * match and their amounts measure the same thing; "200 g butter" and "2 tbsp butter" stay two
 * lines, because adding them needs a density. A line without an amount ("salt to taste") is its
 * own item, beside any line of the same ingredient that has one. Items keep the order in which
 * they first appear.
 */
export const aggregateShoppingList = (lines: readonly Ingredient[]): readonly ShoppingListItem[] => {
  const items = new Map<string, { name: string; quantity: number; dimension: Option.Option<Dimension> }>()
  for (const line of lines) {
    const base = Option.map(line.amount, toBase)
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
