import { Option } from "effect"
import type { SilpoProductId } from "./Cart.ts"
import { type Amount, dimensionOf, toBase } from "./Quantity.ts"

// How much of a shop product covers what a ShoppingList asks for. A shop writes a pack's size as
// text ("500г", "1,8л", "5*80г", "10шт", "60+15г") and sells what it weighs by the kilogram.

/** What one pack holds, in grams, millilitres or pieces. */
export interface PackSize {
  readonly quantity: number
  readonly unit: "g" | "ml" | "piece"
}

const packUnits: Readonly<Record<string, { readonly unit: PackSize["unit"]; readonly base: number }>> = {
  г: { unit: "g", base: 1 },
  кг: { unit: "g", base: 1000 },
  мл: { unit: "ml", base: 1 },
  л: { unit: "ml", base: 1000 },
  шт: { unit: "piece", base: 1 }
}

const number = String.raw`\d+(?:[.,]\d+)?`
const packText = new RegExp(
  String.raw`^\s*(?<count>${number}(?:\s*[*xх×]\s*${number}|(?:\s*\+\s*${number})+)?)?\s*(?<unit>кг|мл|шт|г|л)\.?\s*$`,
  "iu"
)

const decimal = (text: string): number => Number(text.trim().replace(",", "."))

/** `5*80` is five of 80 each, `60+15` is 60 and 15 free. */
const counted = (text: string): number =>
  text.includes("+")
    ? text.split("+").reduce((sum, part) => sum + decimal(part), 0)
    : text.split(/[*xх×]/iu).reduce((product, part) => product * decimal(part), 1)

/** The size a shop's pack label names, or none when it cannot be read. A bare "шт" is one piece. */
export const packSize = (label: string): Option.Option<PackSize> => {
  const groups = packText.exec(label)?.groups
  const measure = packUnits[groups?.["unit"]?.toLowerCase() ?? ""]
  if (measure === undefined) return Option.none()
  const count = groups?.["count"]
  if (count === undefined && measure.unit !== "piece") return Option.none()
  const quantity = (count === undefined ? 1 : counted(count)) * measure.base
  return quantity > 0 ? Option.some({ quantity, unit: measure.unit }) : Option.none()
}

/** What of a product decides how much of it to take. */
export interface SoldAs {
  /** Sold by weight: `step`, `stock` and the cart's quantity are then in kilograms. */
  readonly weighted?: boolean | undefined
  readonly step?: number | undefined
  /** How much the shop has, in the quantity's own unit; 0 or absent when it does not say. */
  readonly stock?: number | undefined
  /** The pack's size as the shop writes it. It says nothing about a weighed product. */
  readonly displayRatio?: string | null | undefined
}

/** The most of one product a cart line holds (`CartLine.quantity`). */
const maxQuantity = 1000

const round3 = (value: number): number => Number(value.toFixed(3))

/**
 * What one piece is taken to weigh when a counted line meets something sold by weight and nobody
 * said: a middling vegetable or fruit. One step instead would make ten lemons 200 g.
 */
const assumedGramsPerPiece = 100

/** Kilograms of a weighed product that one amount asks for. */
const kilograms = (amount: Amount, gramsPerPiece = assumedGramsPerPiece): number => {
  const base = toBase(amount)
  // A millilitre is taken to weigh a gram: close enough to choose how much to buy.
  return (dimensionOf(base.unit) === "count" ? base.quantity * gramsPerPiece : base.quantity) / 1000
}

/** Packs of `pack` that one amount asks for, not yet rounded, or none when it cannot be told. */
const packs = (amount: Amount, pack: PackSize, gramsPerPiece: number | undefined): Option.Option<number> => {
  const base = toBase(amount)
  if (dimensionOf(base.unit) === "count") {
    const each = pack.unit === "piece" ? 1 : (gramsPerPiece ?? assumedGramsPerPiece)
    return Option.some((base.quantity * each) / pack.quantity)
  }
  if (pack.unit !== "piece") return Option.some(base.quantity / pack.quantity)
  return Option.map(Option.fromUndefinedOr(gramsPerPiece), (grams) => base.quantity / grams / pack.quantity)
}

/** The most of the need, as a share of it, that may be left out to save a step. */
const spared = 0.1

/**
 * The steps to take for `desired`: rounded up, or one fewer when the last step would be mostly
 * unused, that is when what it is for is under half a step and at most a tenth of the need. A need
 * of a whole number of steps gets them all. Never none.
 */
const stepsFor = (desired: number, step: number): number => {
  const up = Math.ceil((desired - 1e-9) / step)
  const left = desired - (up - 1) * step
  const wasted = left < step / 2 - 1e-9 && left <= desired * spared + 1e-9
  return Math.max(1, wasted ? up - 1 : up)
}

/**
 * The cart quantity of one product that covers every line it was chosen for: their amounts add up
 * first and are rounded to the product's step once, so two half bottles of oil make one bottle.
 * A last step that would be mostly unused is not bought: 515 ml is one half-litre bottle.
 * A line whose amount cannot be compared with the pack adds nothing to what the others need, and
 * when none can be compared it is one step. The shop's stock caps the answer.
 */
export const cartQuantity = (
  amounts: readonly Option.Option<Amount>[],
  product: SoldAs,
  gramsPerPiece?: number
): number => {
  const step = product.step !== undefined && product.step > 0 ? product.step : 1
  const pack = Option.flatMap(Option.fromNullishOr(product.displayRatio), packSize)
  const needed = amounts.flatMap((given) =>
    Option.toArray(
      Option.flatMap(given, (amount) =>
        product.weighted === true
          ? Option.some(kilograms(amount, gramsPerPiece))
          : Option.flatMap(pack, (size) => packs(amount, size, gramsPerPiece))
      )
    )
  )
  const desired = needed.length === 0 ? step : needed.reduce((sum, value) => sum + value, 0)
  const steps = Math.min(stepsFor(desired, step), Math.floor(maxQuantity / step))
  const rounded = round3(steps * step)
  const stock = product.stock ?? 0
  if (stock <= 0 || rounded <= stock) return rounded
  const available = Math.floor((stock + 1e-9) / step)
  return available >= 1 ? round3(available * step) : round3(stock)
}

/** One ShoppingList line that a product was chosen for. */
export interface ChosenLine {
  readonly product: SoldAs & { readonly productId: SilpoProductId }
  readonly amount: Option.Option<Amount>
  readonly gramsPerPiece?: number | undefined
}

/**
 * The cart quantity of each chosen product, once, however many lines chose it. Lines are never
 * rounded one by one and added: 100 ml and 100 ml of oil are one bottle, 600 ml and 15 ml of a
 * 0.5 l one are two.
 */
export const productQuantities = (lines: readonly ChosenLine[]): ReadonlyMap<SilpoProductId, number> =>
  new Map(
    lines.map(({ product }) => {
      const sharing = lines.filter((line) => line.product.productId === product.productId)
      return [
        product.productId,
        cartQuantity(
          sharing.map((line) => line.amount),
          product,
          sharing.map((line) => line.gramsPerPiece).find((grams) => grams !== undefined)
        )
      ]
    })
  )
