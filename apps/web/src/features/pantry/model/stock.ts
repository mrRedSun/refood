import type { PantryAmount, StapleLevel } from "@refood/domain"

// How an amount is stepped by plus and minus, and how it is written.

export type Direction = 1 | -1

/** The most an amount can be (`PantryAmountTooLarge` above it). */
export const largestAmount = 1_000_000

/** Float noise left by halves and thirds of a step. */
const slack = 1e-9

/**
 * The round step for an amount of `quantity`, going `direction`. A size is a band that a step leaves
 * and enters the same way, so minus after plus, and plus after minus, come back.
 */
const stepOf = (quantity: number, unit: PantryAmount["unit"], direction: Direction): number => {
  if (unit === "piece") return 1
  // Going down from a border uses the step of the band below it.
  const at = direction === 1 ? quantity : quantity - slack
  if (at < 100) return 10
  if (at < 500) return 50
  if (at < 2000) return 100
  return 500
}

/** The amount one tap on plus or minus leaves; zero is none left. */
export const stepQuantity = (quantity: number, unit: PantryAmount["unit"], direction: Direction): number => {
  const step = stepOf(quantity, unit, direction)
  const steps = quantity / step
  const next = direction === 1 ? (Math.floor(steps + slack) + 1) * step : (Math.ceil(steps - slack) - 1) * step
  return Math.min(largestAmount, Math.max(0, next))
}

export interface ShownAmount {
  readonly quantity: number
  readonly unit: "g" | "kg" | "ml" | "l" | "piece"
}

/** From a thousand, grams read as kilograms and millilitres as litres. */
export const displayAmount = ({
  quantity,
  unit
}: {
  readonly quantity: number
  readonly unit: PantryAmount["unit"]
}): ShownAmount => {
  if (unit === "piece" || quantity < 1000) return { quantity, unit }
  return { quantity: quantity / 1000, unit: unit === "g" ? "kg" : "l" }
}

/** What one tap on a staple turns its level into. */
export const nextLevel: Readonly<Record<StapleLevel, StapleLevel>> = { onHand: "low", low: "out", out: "onHand" }
