import {
  type AggregateVersion,
  PantryAmount,
  type PantryChange,
  type PantryItem,
  type PantryItemId,
  PantryStock,
  type StapleLevel
} from "@refood/domain"
import { Option, Schema } from "effect"
import { type Direction, nextLevel, stepQuantity } from "./stock.ts"

// Quick taps on one item, collected into one change.

export type Tap = { readonly _tag: "Step"; readonly direction: Direction } | { readonly _tag: "Cycle" }

/** What the taps have come to. A quantity of zero is none left. */
export type Target =
  | { readonly _tag: "Amount"; readonly quantity: number; readonly unit: PantryAmount["unit"] }
  | { readonly _tag: "Level"; readonly level: StapleLevel }

/** Taps the api has not been told about. */
export interface Taps {
  readonly itemId: PantryItemId
  /** The version the Member was looking at when they first tapped. */
  readonly version: AggregateVersion
  readonly from: PantryStock
  readonly target: Target
  /** Net taps of plus and minus, to repeat on an amount somebody else changed. */
  readonly steps: number
}

const targetOf = (stock: PantryStock): Target =>
  stock._tag === "Staple"
    ? { _tag: "Level", level: stock.level }
    : { _tag: "Amount", quantity: stock.amount.quantity, unit: stock.amount.unit }

const isSame = (target: Target, stock: PantryStock): boolean =>
  target._tag === "Level"
    ? stock._tag === "Staple" && stock.level === target.level
    : stock._tag === "Measured" &&
      stock.amount.unit === target.unit &&
      stock.amount.quantity === target.quantity

const applied = (target: Target, tap: Tap): Target => {
  switch (tap._tag) {
    case "Step":
      return target._tag === "Amount"
        ? { ...target, quantity: stepQuantity(target.quantity, target.unit, tap.direction) }
        : target
    case "Cycle":
      return target._tag === "Level" ? { ...target, level: nextLevel[target.level] } : target
  }
}

/** `taps` after one more, or none when they have come back to where they began. */
export const tapped = (taps: Taps | undefined, item: PantryItem, tap: Tap): Taps | undefined => {
  const from = taps?.from ?? item.stock
  const target = applied(taps?.target ?? targetOf(item.stock), tap)
  if (isSame(target, from)) return undefined
  return {
    itemId: item.id,
    version: taps?.version ?? item.version,
    from,
    target,
    steps: (taps?.steps ?? 0) + (tap._tag === "Step" ? tap.direction : 0)
  }
}

const amountOf = Schema.decodeUnknownOption(PantryAmount)

/** The stock a target stands for, or none when nothing is left. */
const stockOf = (target: Target): Option.Option<PantryStock> =>
  target._tag === "Level"
    ? Option.some(PantryStock.cases.Staple.make({ level: target.level }))
    : Option.map(amountOf({ quantity: target.quantity, unit: target.unit }), (amount) =>
        PantryStock.cases.Measured.make({ amount })
      )

/** The one change the taps come to, based on `version`. */
export const changeOf = (taps: Taps, version: AggregateVersion): PantryChange =>
  Option.match(stockOf(taps.target), {
    onNone: () => ({ _tag: "Use", itemId: taps.itemId, version, used: { _tag: "All" } }),
    onSome: (stock) => ({ _tag: "Set", itemId: taps.itemId, version, stock })
  })

/** The item as it reads with the taps applied. With nothing left it keeps its old stock. */
export const shownItem = (item: PantryItem, taps: Taps | undefined): PantryItem =>
  taps === undefined
    ? item
    : Option.match(stockOf(taps.target), { onNone: () => item, onSome: (stock) => ({ ...item, stock }) })

/** The same taps made on what the item is now: the same steps, or the same level. */
export const repeatOn = (taps: Taps, now: PantryItem): Taps | undefined => {
  if (taps.target._tag === "Level") {
    const target = taps.target
    return now.stock._tag === "Staple" && now.stock.level !== target.level
      ? { itemId: now.id, version: now.version, from: now.stock, target, steps: 0 }
      : undefined
  }
  const direction: Direction = taps.steps < 0 ? -1 : 1
  let next: Taps | undefined
  for (let count = 0; count < Math.abs(taps.steps); count += 1) {
    next = tapped(next, now, { _tag: "Step", direction })
  }
  return next
}
