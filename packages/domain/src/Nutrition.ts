import { Schema } from "effect"

const NonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

/** Energy and macronutrients in 100 g of an ingredient. */
export const NutritionPer100g = Schema.Struct({
  kcal: NonNegative,
  proteinG: NonNegative,
  fatG: NonNegative,
  carbsG: NonNegative
})
export type NutritionPer100g = typeof NutritionPer100g.Type
