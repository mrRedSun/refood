import { Option, Schema } from "effect"
import type { Food, FoodLookup, FoodMatch } from "./Foods.ts"
import type { Locale } from "./Locale.ts"
import type { NutritionPer100g } from "./Nutrition.ts"
import { dimensionOf, PositiveQuantity, toBase, type Unit } from "./Quantity.ts"
import type { Ingredient, RecipeContent } from "./Recipe.ts"

const NonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

/** Energy and macronutrients of an actual amount of food. */
export const NutritionTotals = Schema.Struct({
  kcal: NonNegative,
  proteinG: NonNegative,
  fatG: NonNegative,
  carbsG: NonNegative
})
export type NutritionTotals = typeof NutritionTotals.Type

/**
 * A total computed from ingredients. A `Partial` total names the ingredients it could not count,
 * because their food or weight is not known, so it is a lower bound and no screen can show it as
 * complete. An `approximate` one holds an estimate: a typical weight or variety, or an amount that
 * was guessed or left out.
 */
export const MacroTotal = Schema.TaggedUnion({
  Complete: { totals: NutritionTotals, approximate: Schema.Boolean },
  Partial: { totals: NutritionTotals, approximate: Schema.Boolean, missing: Schema.NonEmptyArray(Schema.String) }
})
export type MacroTotal = typeof MacroTotal.Type

export const zeroTotals: NutritionTotals = { kcal: 0, proteinG: 0, fatG: 0, carbsG: 0 }

export const addTotals = (left: NutritionTotals, right: NutritionTotals): NutritionTotals => ({
  kcal: left.kcal + right.kcal,
  proteinG: left.proteinG + right.proteinG,
  fatG: left.fatG + right.fatG,
  carbsG: left.carbsG + right.carbsG
})

export const scaleTotals = (totals: NutritionTotals, factor: number): NutritionTotals => ({
  kcal: totals.kcal * factor,
  proteinG: totals.proteinG * factor,
  fatG: totals.fatG * factor,
  carbsG: totals.carbsG * factor
})

const ofWeight = (nutrition: NutritionPer100g, grams: number): NutritionTotals => scaleTotals(nutrition, grams / 100)

/**
 * The weight an ingredient line states: its amount when that is a mass, otherwise the weight stored
 * with it.
 */
export const ingredientGrams = (ingredient: Pick<Ingredient, "amount" | "grams">): Option.Option<number> => {
  const fromAmount = Option.flatMap(ingredient.amount, (amount) =>
    dimensionOf(amount.unit) === "mass" ? Option.some(toBase(amount).quantity) : Option.none()
  )
  return Option.orElse(fromAmount, () => ingredient.grams)
}

/** What makes an ingredient's figures approximate. */
export type Estimate =
  /** The line leaves the food's variety or state open. */
  | "variety"
  /** A typical weight of one piece was taken. */
  | "pieceWeight"
  /** A spoon or a cup was weighed. */
  | "spoonMeasure"
  /** The amount itself was guessed from the imported material. */
  | "amount"
  /** No amount, of something whose pinch holds next to nothing. */
  | "toTaste"
  /** The food's figures were written by hand, not taken from a reference table. */
  | "typicalFigures"
  /** The stated weight includes bones, so only the usual edible part of it is counted. */
  | "edibleShare"
  /** The food's figures, or a weight of it, are the model's estimate. */
  | "modelEstimate"
  /** Oil or fat the food is fried in, counted only for what the food takes up. */
  | "fryingOil"

/** Whose figures an ingredient is counted with: its own, or its food's. */
export type FigureSource = { readonly _tag: "Written" } | { readonly _tag: "Food"; readonly food: Food }

export type IngredientNutrition =
  | {
      readonly _tag: "Counted"
      readonly totals: NutritionTotals
      readonly source: FigureSource
      readonly estimates: readonly Estimate[]
    }
  | {
      readonly _tag: "Uncounted"
      /** No food goes by this name, or its weight is not known, or the line states no amount. */
      readonly reason: "noFood" | "noWeight" | "noAmount"
    }

interface Weighed {
  readonly grams: number
  readonly estimates: readonly Estimate[]
}

const spoons: ReadonlySet<Unit> = new Set(["tsp", "tbsp", "cup", "glass"])

/** The weight of a line, by what it states and else by what is known of its food. */
const weigh = (ingredient: Ingredient, food: Option.Option<Food>): Option.Option<Weighed> => {
  const stated = Option.map(ingredientGrams(ingredient), (grams): Weighed => ({ grams, estimates: [] }))
  return Option.orElse(stated, () =>
    Option.flatMap(Option.all([ingredient.amount, food]), ([amount, { gramsPerPiece, gramsPerMl }]) => {
      const { quantity } = toBase(amount)
      switch (dimensionOf(amount.unit)) {
        // A mass amount is a stated weight.
        case "mass":
          return Option.none<Weighed>()
        case "count":
          return Option.map(Option.fromUndefinedOr(gramsPerPiece), (grams): Weighed => ({
            grams: quantity * grams,
            estimates: ["pieceWeight"]
          }))
        case "volume":
          return Option.map(Option.fromUndefinedOr(gramsPerMl), (grams): Weighed => ({
            grams: quantity * grams,
            estimates: spoons.has(amount.unit) ? ["spoonMeasure"] : []
          }))
      }
    })
  )
}

const holdsNothing = ({ kcal, proteinG, fatG, carbsG }: NutritionPer100g): boolean =>
  kcal + proteinG + fatG + carbsG === 0

const uncounted = (reason: "noFood" | "noWeight" | "noAmount"): IngredientNutrition => ({ _tag: "Uncounted", reason })

const guessedAmount = (ingredient: Ingredient): readonly Estimate[] =>
  Option.exists(ingredient.confidence, (confidence) => confidence._tag === "Estimated") ? ["amount"] : []

/** Whether a line was weighed with a weight that only an estimate gave. */
const weighedByEstimate = (ingredient: Ingredient, { borrowed }: FoodMatch): boolean =>
  Option.isNone(ingredientGrams(ingredient)) &&
  Option.exists(ingredient.amount, ({ unit }) => {
    const dimension = dimensionOf(unit)
    return (dimension === "count" && borrowed.piece) || (dimension === "volume" && borrowed.ml)
  })

const byFood = (ingredient: Ingredient, match: FoodMatch): IngredientNutrition => {
  const { food, assumed, edibleShare } = match
  const source: FigureSource = { _tag: "Food", food }
  const counted = (totals: NutritionTotals, estimates: readonly Estimate[]): IngredientNutrition => ({
    _tag: "Counted",
    totals,
    source,
    estimates
  })
  const modelled: readonly Estimate[] = food.source._tag === "Estimate" ? ["modelEstimate"] : []
  // Water and salt add nothing, whatever their amount.
  if (holdsNothing(food.per100g)) {
    return counted(zeroTotals, modelled)
  }
  const weighed = weigh(ingredient, Option.some(food))
  if (Option.isNone(weighed)) {
    // A few cloves or a pinch of a spice; but a count of what is also a vegetable is not a pinch.
    const pinch =
      food.negligible === true &&
      Option.match(ingredient.amount, {
        onNone: () => true,
        onSome: () => food.atMostG === undefined
      })
    if (pinch) {
      return counted(zeroTotals, [...modelled, "toTaste"])
    }
    return uncounted(Option.isNone(ingredient.amount) ? "noAmount" : "noWeight")
  }
  const { grams, estimates } = weighed.value
  if (food.atMostG !== undefined && grams > food.atMostG) {
    return uncounted("noFood")
  }
  // A stated weight includes the bones; a piece weight is already what is eaten.
  const share = Option.filter(edibleShare, () => Option.isSome(ingredientGrams(ingredient)))
  const eaten = grams * Option.getOrElse(share, () => 1)
  return counted(ofWeight(food.per100g, eaten), [
    ...(assumed ? (["variety"] as const) : []),
    ...(food.source._tag === "Typical" ? (["typicalFigures"] as const) : []),
    ...(food.source._tag === "Estimate" || weighedByEstimate(ingredient, match) ? (["modelEstimate"] as const) : []),
    ...(Option.isSome(share) ? (["edibleShare"] as const) : []),
    ...estimates,
    ...guessedAmount(ingredient)
  ])
}

/**
 * The nutrition of one ingredient line. Figures written on the line itself stand; else those of the
 * food it names. Amounts are counted as listed, oil for frying included: `lineNutrition` counts a
 * line within its Recipe.
 */
export const ingredientNutrition = (ingredient: Ingredient, foods: FoodLookup): IngredientNutrition => {
  const match = foods(ingredient)
  if (Option.isNone(ingredient.nutrition)) {
    return Option.match(match, { onNone: () => uncounted("noFood"), onSome: (found) => byFood(ingredient, found) })
  }
  const written = ingredient.nutrition.value
  return Option.match(
    weigh(
      ingredient,
      Option.map(match, ({ food }) => food)
    ),
    {
      onNone: () => uncounted(Option.isNone(ingredient.amount) ? "noAmount" : "noWeight"),
      onSome: ({ grams, estimates }) => ({
        _tag: "Counted",
        totals: ofWeight(written, grams),
        source: { _tag: "Written" },
        estimates: [...estimates, ...guessedAmount(ingredient)]
      })
    }
  )
}

/** Fat that fried food plausibly takes up, per serving: about a tablespoon. */
export const fryingOilTakenUpG = 15

/**
 * More fat per serving than a dish that is only sautéed in it or dressed with it holds; past it, a
 * line that a frying step uses is the medium the food is fried in.
 */
const fryingMediumOverG = 40

/** A step that fries, in English or Ukrainian: fry, deep-fry, smazhyty, obsmazhyty, fryt'yur. */
const frying = /\bfr(?:y|ies|ied|ying)\b|deep[- ]?fr|фритюр|смаж/iu

/** Whether a counted line is nearly all fat, as oil, lard, ghee and tallow are. */
const isFat = ({ kcal, fatG }: NutritionTotals): boolean => fatG > 0 && fatG * 9 >= kcal * 0.95

/**
 * The nutrition of the line at `index` of a Recipe. Oil or fat that a frying step uses, in more than
 * a dish holds, counts only for what the food takes up, `fryingOilTakenUpG` a serving, and is
 * marked as an estimate. The amount itself stays as listed, for the ingredients and the shopping.
 */
export const lineNutrition = (
  content: Pick<RecipeContent, "ingredients" | "steps"> & { readonly servings: number },
  index: number,
  foods: FoodLookup
): IngredientNutrition => {
  const ingredient = content.ingredients[index]
  if (ingredient === undefined) {
    return uncounted("noFood")
  }
  const found = ingredientNutrition(ingredient, foods)
  if (found._tag === "Uncounted" || !isFat(found.totals)) {
    return found
  }
  const using = content.steps.filter((step) => (step.uses ?? []).some((use) => use.ingredient === index))
  const fried = (using.length > 0 ? using : content.steps).some((step) => frying.test(step.text))
  const keep = (fryingOilTakenUpG * content.servings) / found.totals.fatG
  if (!fried || found.totals.fatG <= fryingMediumOverG * content.servings) {
    return found
  }
  return { ...found, totals: scaleTotals(found.totals, keep), estimates: [...found.estimates, "fryingOil"] }
}

const totalOf = (totals: NutritionTotals, approximate: boolean, missing: readonly string[]): MacroTotal => {
  const [first, ...rest] = missing
  return first === undefined
    ? MacroTotal.cases.Complete.make({ totals, approximate })
    : MacroTotal.cases.Partial.make({ totals, approximate, missing: [first, ...rest] })
}

const missingOf = (total: MacroTotal): readonly string[] => (total._tag === "Partial" ? total.missing : [])

/** Adds totals that may each be partial or approximate, keeping every missing ingredient. */
export const combine = (parts: readonly MacroTotal[]): MacroTotal =>
  totalOf(
    parts.reduce((sum, part) => addTotals(sum, part.totals), zeroTotals),
    parts.some((part) => part.approximate),
    parts.flatMap(missingOf)
  )

/** The whole Recipe's nutrition, computed from its ingredients. */
export const recipeTotal = (
  content: Pick<RecipeContent, "ingredients" | "steps" | "servings">,
  foods: FoodLookup
): MacroTotal =>
  combine(
    content.ingredients.map((ingredient, index) => {
      const line = lineNutrition(content, index, foods)
      return line._tag === "Counted"
        ? totalOf(line.totals, line.estimates.length > 0, [])
        : totalOf(zeroTotals, false, [ingredient.name])
    })
  )

const oneServing = PositiveQuantity.make(1)

const portionOf = (whole: MacroTotal, factor: number): MacroTotal =>
  totalOf(scaleTotals(whole.totals, factor), whole.approximate, missingOf(whole))

/** The mean of several figures, still naming everything they lack; a complete zero for none. */
export const average = (parts: readonly MacroTotal[]): MacroTotal =>
  portionOf(combine(parts), 1 / Math.max(1, parts.length))

/**
 * The nutrition computed from a Recipe's ingredients for one serving, or for `servings` servings
 * (which may be a fraction). It ignores a Member's override, so a plan or a day rolls up with
 * `servingMacros`, which applies it.
 */
export const servingTotal = (
  content: Pick<RecipeContent, "ingredients" | "steps" | "servings">,
  foods: FoodLookup,
  servings: PositiveQuantity = oneServing
): MacroTotal => portionOf(recipeTotal(content, foods), servings / content.servings)

/**
 * The nutrition of a whole Recipe as Members see it: a Member's override replaces the total
 * computed from ingredients, and is complete by definition.
 */
export const recipeMacros = (
  content: RecipeContent,
  override: Option.Option<NutritionTotals>,
  foods: FoodLookup
): MacroTotal =>
  Option.match(override, {
    onNone: () => recipeTotal(content, foods),
    onSome: (totals) => MacroTotal.cases.Complete.make({ totals, approximate: false })
  })

/** The nutrition of `servings` servings, using a Member's override when there is one. */
export const servingMacros = (
  content: RecipeContent,
  override: Option.Option<NutritionTotals>,
  foods: FoodLookup,
  servings: PositiveQuantity = oneServing
): MacroTotal => portionOf(recipeMacros(content, override, foods), servings / content.servings)

/** What of a total a screen writes, computed here or sent by the api. */
type ShownTotal = { readonly totals: NutritionTotals; readonly approximate: boolean } & (
  { readonly _tag: "Complete" } | { readonly _tag: "Partial"; readonly missing: readonly string[] }
)

/** How many ingredient lines a total lacks. */
export const uncountedLines = (total: ShownTotal): number => (total._tag === "Partial" ? total.missing.length : 0)

/** A whole number, marked when it is approximate. */
export const figureText = (locale: Locale, value: number, approximate: boolean): string =>
  `${approximate ? "≈\u00a0" : ""}${new Intl.NumberFormat(locale).format(Math.round(value))}`

/**
 * The calories of a total as every screen writes them, without the unit: "520", "≈ 520" with an
 * estimate in it, and "≈ 520+" when it still lacks something. None when nothing could be counted,
 * where only the number of lines missing says anything.
 */
export const energyFigure = (locale: Locale, total: ShownTotal): Option.Option<string> => {
  const partial = total._tag === "Partial"
  if (partial && Math.round(total.totals.kcal) === 0) {
    return Option.none()
  }
  return Option.some(`${figureText(locale, total.totals.kcal, total.approximate)}${partial ? "+" : ""}`)
}
