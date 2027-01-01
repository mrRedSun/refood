import { PantryChange, type PantryItemId, PantryUsed, type UsedFromPantry } from "@refood/domain"
import { Option } from "effect"
import type { Reviewed, ReviewRow } from "../../../components/review.ts"

export interface UsedWords {
  /** An amount as it is written, such as "500 g". */
  readonly written: (quantity: number, unit: "g" | "ml" | "piece") => string
  /** A quantity alone, as a field holds it. */
  readonly typed: (quantity: number) => string
  readonly maybeFor: (ingredient: string) => string
  readonly hasAtHome: (amount: string) => string
  readonly allAtHome: string
}

/** A name as a list shows it: with a capital first letter, whoever wrote it without one. */
const capitalized = (name: string): string => name.replace(/^\p{Ll}/u, (letter) => letter.toLocaleUpperCase())

/** The offer's rows: clear matches ticked, unsure ones not, each with one hint. */
export const usedRows = (used: readonly UsedFromPantry[], words: UsedWords): readonly ReviewRow<PantryItemId>[] =>
  used.flatMap(({ item, match, ingredient, quantity }) => {
    // Staples are not measured, so there is nothing to take from one.
    if (item.stock._tag === "Staple") return []
    const held = item.stock.amount
    const hint =
      match === "maybe"
        ? words.maybeFor(ingredient)
        : // The same figure is not written twice.
          Option.contains(quantity, held.quantity)
          ? words.allAtHome
          : words.hasAtHome(words.written(held.quantity, held.unit))
    return [
      {
        id: item.id,
        name: capitalized(item.name),
        hint: Option.some(hint),
        chosen: match === "clear",
        amount: {
          _tag: "Editable",
          unit: held.unit,
          initial: Option.match(quantity, { onNone: () => "", onSome: words.typed })
        }
      }
    ]
  })

/** The confirmed rows as changes to the Pantry, at the versions that were read. */
export const usedChanges = (
  used: readonly UsedFromPantry[],
  confirmed: readonly Reviewed<PantryItemId>[]
): readonly PantryChange[] =>
  confirmed.flatMap(({ row, amount }) => {
    const found = used.find(({ item }) => item.id === row.id)
    return found === undefined || Option.isNone(amount)
      ? []
      : [
          PantryChange.cases.Use.make({
            itemId: found.item.id,
            version: found.item.version,
            used: PantryUsed.cases.Part.make({ amount: amount.value })
          })
        ]
  })
