import { Schema } from "effect"

const Grams = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }))

/**
 * Energy and macronutrients in 100 g of an ingredient. 100 g holds at most 100 g of any nutrient,
 * and pure fat, the densest food, has about 900 kcal, so larger values are input errors.
 */
export const NutritionPer100g = Schema.Struct({
  kcal: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 900 })),
  proteinG: Grams,
  fatG: Grams,
  carbsG: Grams
})
export type NutritionPer100g = typeof NutritionPer100g.Type
