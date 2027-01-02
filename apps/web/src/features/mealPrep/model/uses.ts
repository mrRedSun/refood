// How much of a food goes into a step. Pure.
import { type Amount, PositiveQuantity, type PrepUse } from "@refood/domain"
import { Option } from "effect"

/** What goes in altogether, when every dish counts it in the same unit. */
export const wholeAmount = ({ dishes }: PrepUse): Option.Option<Amount> => {
  const [first] = dishes
  if (first?.amount === undefined) return Option.none()
  const { unit } = first.amount
  const amounts = dishes.flatMap(({ amount }) => (amount?.unit === unit ? [amount.quantity] : []))
  if (amounts.length < dishes.length) return Option.none()
  // In thousandths, so that tenths add up exactly.
  const quantity = amounts.reduce((sum, amount) => sum + Math.round(amount * 1000), 0) / 1000
  return Option.some({ unit, quantity: PositiveQuantity.make(quantity) })
}
