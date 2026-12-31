import { Option, Schema } from "effect"

/**
 * Units an ingredient amount can be written in. Kitchen measures convert at fixed metric values:
 * a teaspoon is 5 ml, a tablespoon 15 ml, a cup 250 ml and a glass (склянка) 200 ml.
 */
export const Unit = Schema.Literals(["g", "kg", "ml", "l", "tsp", "tbsp", "cup", "glass", "piece"])
export type Unit = typeof Unit.Type

/** What a unit measures. Amounts convert only within one dimension. */
export type Dimension = "mass" | "volume" | "count"

const units: Record<Unit, { readonly dimension: Dimension; readonly base: number }> = {
  g: { dimension: "mass", base: 1 },
  kg: { dimension: "mass", base: 1000 },
  ml: { dimension: "volume", base: 1 },
  l: { dimension: "volume", base: 1000 },
  tsp: { dimension: "volume", base: 5 },
  tbsp: { dimension: "volume", base: 15 },
  cup: { dimension: "volume", base: 250 },
  glass: { dimension: "volume", base: 200 },
  piece: { dimension: "count", base: 1 }
}

/** The unit every amount of a dimension is converted to before amounts are added up. */
export const baseUnit: Record<Dimension, Unit> = { mass: "g", volume: "ml", count: "piece" }

export const dimensionOf = (unit: Unit): Dimension => units[unit].dimension

/** A finite number above zero. */
export const PositiveQuantity = Schema.Finite.check(Schema.isGreaterThan(0)).pipe(Schema.brand("PositiveQuantity"))
export type PositiveQuantity = typeof PositiveQuantity.Type

/**
 * An amount of an ingredient, such as 200 g or 2 tbsp, as a Member types it or an import reads it:
 * between 0.001 and 1,000,000. Conversions and scaling keep a quantity finite and above zero, but
 * a derived amount can fall outside these bounds (1,000,000 kg is 1e9 g). Derived amounts are for
 * display and totals; check one with `Schema.is(Amount)` before storing it as typed content.
 */
export const Amount = Schema.Struct({
  quantity: PositiveQuantity.check(Schema.isBetween({ minimum: 0.001, maximum: 1_000_000 })),
  unit: Unit
})
export type Amount = typeof Amount.Type

/**
 * The amount in another unit of the same dimension, or none when the dimensions differ: grams and
 * millilitres need a density, which an amount does not carry.
 */
export const convert = (amount: Amount, to: Unit): Option.Option<Amount> => {
  const from = units[amount.unit]
  const target = units[to]
  if (from.dimension !== target.dimension) {
    return Option.none()
  }
  return Option.some({ quantity: PositiveQuantity.make((amount.quantity * from.base) / target.base), unit: to })
}

/** The amount in the base unit of its dimension: grams, millilitres or pieces. */
export const toBase = (amount: Amount): Amount => {
  const { dimension, base } = units[amount.unit]
  return { quantity: PositiveQuantity.make(amount.quantity * base), unit: baseUnit[dimension] }
}
