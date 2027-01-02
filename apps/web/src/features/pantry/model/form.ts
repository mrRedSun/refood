import {
  Amount,
  type Locale,
  PantryAmount,
  type PantryChange,
  pantryScaled,
  type PantryItem,
  PantryName,
  type PantryPlace,
  type PantryStockInput,
  PositiveQuantity,
  proposedPlace,
  type StapleLevel
} from "@refood/domain"
import { Option, Schema } from "effect"

// The form that adds an item or edits one, and the change it comes to.

export type StockKind = "amount" | "staple"
export type FormUnit = ReturnType<typeof pantryScaled>["unit"]
export const formUnits: readonly FormUnit[] = ["g", "kg", "ml", "l", "piece"]

export interface Draft {
  readonly name: string
  readonly place: PantryPlace
  /** Whether the Member, or the place being shown, picked the place; else it follows the food (`placeOf`). */
  readonly placeChosen: boolean
  readonly kind: StockKind
  readonly quantity: string
  readonly unit: FormUnit
  readonly level: StapleLevel
}

export const typedQuantity = (locale: Locale, value: number): string =>
  new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 6 }).format(value)

export const emptyDraft = (place: PantryPlace | undefined): Draft => ({
  name: "",
  place: place ?? "pantry",
  placeChosen: place !== undefined,
  kind: "amount",
  quantity: "",
  unit: "piece",
  level: "onHand"
})

export const draftOf = (item: PantryItem, locale: Locale): Draft => {
  const shown = item.stock._tag === "Measured" ? pantryScaled(item.stock.amount) : undefined
  return {
    name: item.name,
    place: item.place,
    placeChosen: true,
    kind: shown === undefined ? "staple" : "amount",
    quantity: shown === undefined ? "" : typedQuantity(locale, shown.quantity),
    unit: shown?.unit ?? "piece",
    level: item.stock._tag === "Staple" ? item.stock.level : "onHand"
  }
}

/**
 * The place of the draft. Until one is picked, it follows the name: where the Pantry keeps that food,
 * or else where it usually goes. Before there is a name, a staple goes with the spices.
 */
export const placeOf = (draft: Draft, pantry: readonly PantryItem[]): PantryPlace => {
  if (draft.placeChosen) return draft.place
  if (draft.name.trim() !== "") return proposedPlace(draft.name, pantry)
  return draft.kind === "staple" ? "spices" : "pantry"
}

const decodeAmount = Schema.decodeUnknownOption(Amount)
const decodePantryAmount = Schema.decodeUnknownOption(PantryAmount)
const decodeName = Schema.decodeUnknownOption(PantryName)

const parsed = (quantity: string): number => Number(quantity.trim().replace(",", "."))

/** A typed amount in the units the Pantry keeps, to thousandths; none when it is no amount. */
export const typedAmount = (quantity: string, unit: FormUnit): Option.Option<PantryAmount> => {
  const scale = unit === "kg" || unit === "l" ? 1000 : 1
  return decodePantryAmount({
    quantity: Math.round(parsed(quantity) * scale * 1000) / 1000,
    unit: unit === "kg" ? "g" : unit === "l" ? "ml" : unit
  })
}

/** The stock typed, with a comma or a point; none when the amount is no amount. */
const stockFrom = (draft: Draft): Option.Option<PantryStockInput> => {
  if (draft.kind === "staple") return Option.some({ _tag: "Staple", level: draft.level })
  return Option.map(decodeAmount({ quantity: parsed(draft.quantity), unit: draft.unit }), (amount) => ({
    _tag: "Measured",
    amount
  }))
}

/** The stock as the Pantry keeps it, to tell whether it was changed. */
const kept = (stock: PantryStockInput): PantryStockInput => {
  if (stock._tag === "Staple") return stock
  const { quantity, unit } = stock.amount
  if (unit !== "kg" && unit !== "l") return stock
  return {
    _tag: "Measured",
    amount: {
      quantity: PositiveQuantity.make(Math.round(quantity * 1_000_000) / 1000),
      unit: unit === "kg" ? "g" : "ml"
    }
  }
}

const sameStock = (left: PantryStockInput, right: PantryStockInput): boolean =>
  left._tag === "Staple"
    ? right._tag === "Staple" && left.level === right.level
    : right._tag === "Measured" &&
      left.amount.unit === right.amount.unit &&
      left.amount.quantity === right.amount.quantity

export type Filled =
  | { readonly _tag: "Invalid"; readonly field: "name" | "amount" }
  | { readonly _tag: "Unchanged" }
  | { readonly _tag: "Change"; readonly change: PantryChange }

/** A new item without `item`, else what differs from it, based on its version. */
export const changeFrom = (draft: Draft, item: PantryItem | undefined, pantry: readonly PantryItem[]): Filled => {
  const name = decodeName(draft.name)
  if (Option.isNone(name)) return { _tag: "Invalid", field: "name" }
  const stock = stockFrom(draft)
  if (Option.isNone(stock)) return { _tag: "Invalid", field: "amount" }
  if (item === undefined) {
    return {
      _tag: "Change",
      change: { _tag: "Add", name: name.value, place: placeOf(draft, pantry), stock: stock.value }
    }
  }
  const changes = {
    ...(name.value === item.name ? {} : { name: name.value }),
    ...(draft.place === item.place ? {} : { place: draft.place }),
    ...(sameStock(kept(stock.value), item.stock) ? {} : { stock: stock.value })
  }
  return Object.keys(changes).length === 0
    ? { _tag: "Unchanged" }
    : { _tag: "Change", change: { _tag: "Set", itemId: item.id, version: item.version, ...changes } }
}

/** The draft over `next`: what the Member typed over `base` stays, the rest follows `next`. */
export const rebaseDraft = (draft: Draft, base: PantryItem, next: PantryItem, locale: Locale): Draft => {
  const was = draftOf(base, locale)
  const is = draftOf(next, locale)
  const amountTouched =
    draft.kind !== was.kind || draft.quantity !== was.quantity || draft.unit !== was.unit || draft.level !== was.level
  return {
    ...(amountTouched ? draft : is),
    name: draft.name === was.name ? is.name : draft.name,
    place: draft.place === was.place ? is.place : draft.place,
    placeChosen: true
  }
}
