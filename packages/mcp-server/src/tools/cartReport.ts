import type { Amount, CartComparison, CartProduct, ComparedFood } from "@refood/domain"
import { Option } from "effect"

// A comparison of the cart with the plan, as the chef reads it: what is missing first, amounts as
// text, and the two lists silpo_sync_cart takes as they are.

const text = ({ quantity, unit }: Amount): string => `${String(quantity)} ${unit}`

const texts = (amounts: readonly Amount[]): string => amounts.map(text).join(" + ")

const line = ({ known, productId, quantity }: CartProduct) =>
  Option.match(known, {
    onNone: () => ({ productId, quantity, unnamed: true as const }),
    onSome: ({ title, unit }) => ({ productId, title, quantity, ...(unit === "unknown" ? {} : { unit }) })
  })

const said = (food: ComparedFood) => ({
  food: food.food,
  ...(food.need.length === 0 ? {} : { need: texts(food.need) }),
  ...(food.atHome.length === 0 ? {} : { atHome: texts(food.atHome) }),
  ...(food.amountUnknown ? { amountAtHomeUnknown: true as const } : {}),
  ...Option.match(food.maybeAtHome, {
    onNone: () => ({}),
    onSome: ({ amount, name }) => ({
      maybeAtHome: Option.match(amount, { onNone: () => name, onSome: (value) => `${name}, ${text(value)}` })
    })
  })
})

/** The report; a part with nothing in it is left out. */
export const cartReport = ({ foods, others, unnamed }: CartComparison) => {
  const parts = {
    missing: foods.flatMap((food) =>
      food.verdict._tag === "Missing" ? [{ ...said(food), buy: texts(food.verdict.buy) }] : []
    ),
    tooLittle: foods.flatMap((food) =>
      food.verdict._tag === "Short"
        ? [
            {
              ...said(food),
              shortBy: text(food.verdict.by),
              inCart: food.inCart.map(line),
              raise: food.verdict.add
            }
          ]
        : []
    ),
    surplus: foods.flatMap((food) =>
      food.verdict._tag === "Surplus"
        ? [{ ...said(food), inCart: food.inCart.map(line), lower: food.verdict.lower }]
        : []
    ),
    cannotCompare: foods.flatMap((food) =>
      food.verdict._tag === "Unsure" ? [{ ...said(food), inCart: food.inCart.map(line) }] : []
    ),
    enough: foods.flatMap((food) => (food.verdict._tag === "Enough" ? [said(food)] : [])),
    atHomeNotInCart: foods.flatMap((food) => (food.verdict._tag === "AtHome" ? [said(food)] : [])),
    notMatchedToThePlan: others.map(line),
    unnamed: unnamed.map(line)
  }
  const lower = foods.flatMap((food) =>
    food.verdict._tag === "Surplus" ? food.verdict.lower.map(({ productId, to }) => ({ productId, quantity: to })) : []
  )
  const raise = foods.flatMap((food) =>
    food.verdict._tag === "Short" ? [{ productId: food.verdict.add.productId, quantity: food.verdict.add.to }] : []
  )
  return {
    ...Object.fromEntries(Object.entries(parts).filter(([, part]) => part.length > 0)),
    ...(raise.length === 0 ? {} : { raiseWith: { items: raise } }),
    ...(lower.length === 0 ? {} : { lowerWith: { mode: "set" as const, items: lower } })
  }
}
