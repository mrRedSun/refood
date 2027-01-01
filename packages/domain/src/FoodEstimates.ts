import { DateTime, Duration, Option, Schema } from "effect"
import { allWords, type FoodLookup, type FoodMatch, identityOfNote, Food, type NamedLine, isFiller } from "./Foods.ts"
import { ingredientGrams, ingredientNutrition } from "./Macros.ts"
import { NutritionPer100g } from "./Nutrition.ts"
import type { Ingredient } from "./Recipe.ts"

// What is known of a food beyond the reference list: the model's estimate of one it does not know,
// or lacks a weight for. Pure: which line asks for what, what of an answer is believed, and when a
// food is asked about again.

/**
 * The key one ingredient line's food is kept under: its name and its note, without the words that
 * change nothing. Two lines share it only when both say the same of the food.
 */
export const FoodKey = Schema.NonEmptyString.pipe(Schema.brand("FoodKey"))
export type FoodKey = typeof FoodKey.Type

const keyWords = (text: string): string =>
  allWords(text)
    .filter((word) => !isFiller(word))
    .sort()
    .join(" ")

const keyOf = (name: string, note: string | undefined): FoodKey => {
  const noted = note === undefined ? "" : keyWords(note)
  return FoodKey.make(`${keyWords(name) || name.toLowerCase()}${noted === "" ? "" : ` | ${noted}`}`)
}

/**
 * The keys a line's food is looked up under, the first being the one it is kept under. The bare name
 * is enough when the reference list reads the line and its name alone as one food, and the note says
 * no state or percentage: then the note does not say which food it is.
 */
export const foodKeys = (line: NamedLine, reference: FoodLookup): readonly [FoodKey, ...FoodKey[]] => {
  const full = keyOf(line.name, line.note)
  const bare = keyOf(line.name, undefined)
  if (full === bare || identityOfNote(line.note).length > 0) {
    return [full]
  }
  const id = (match: Option.Option<FoodMatch>) => Option.getOrUndefined(Option.map(match, ({ food }) => food.id))
  const whole = id(reference(line))
  return whole !== undefined && whole === id(reference({ ...line, note: undefined })) ? [bare] : [full]
}

const Grams = (least: number, most: number) => Schema.Finite.check(Schema.isBetween({ minimum: least, maximum: most }))

/** The figures of a food as they are kept, whoever gave them. */
export const FoodFigures = Schema.Struct({
  per100g: NutritionPer100g,
  gramsPerPiece: Schema.NullOr(Grams(0.1, 5000)),
  gramsPerMl: Schema.NullOr(Grams(0.1, 2)),
  /** A pinch holds next to nothing, so a line without an amount counts as nothing. */
  negligible: Schema.Boolean
})
export type FoodFigures = typeof FoodFigures.Type

/** A food the model estimated. */
export const EstimatedFood = Schema.Struct({
  key: FoodKey,
  /** The name as one line wrote it, for reading. */
  name: Schema.NonEmptyString,
  figures: FoodFigures
})
export type EstimatedFood = typeof EstimatedFood.Type

/**
 * Whether figures are possible: 100 g holds no more than 100 g of nutrients, and its energy is about
 * what 4 kcal per gram of protein and carbohydrate and 9 per gram of fat give. Fibre lowers it and
 * alcohol and acids raise it, so the margin is wide.
 */
export const plausible = ({ kcal, proteinG, fatG, carbsG }: NutritionPer100g): boolean => {
  const sum = 4 * proteinG + 9 * fatG + 4 * carbsG
  return (
    proteinG + fatG + carbsG <= 101 && kcal >= Math.min(sum - 30, sum * 0.6) && kcal <= sum + Math.max(30, sum * 0.2)
  )
}

const foodOf = ({ key, name, figures }: EstimatedFood): Food =>
  Food.make({
    id: key,
    source: { _tag: "Estimate" },
    per100g: figures.per100g,
    en: [name],
    uk: [name],
    ...(figures.gramsPerPiece === null ? {} : { gramsPerPiece: figures.gramsPerPiece }),
    ...(figures.gramsPerMl === null ? {} : { gramsPerMl: figures.gramsPerMl }),
    ...(figures.negligible ? { negligible: true } : {})
  })

/** A reference food with the weights it lacks taken from an estimate of the same line. */
const completed = (match: FoodMatch, estimate: Option.Option<Food>): FoodMatch =>
  Option.match(estimate, {
    onNone: () => match,
    onSome: ({ gramsPerPiece, gramsPerMl }) => {
      const piece = match.food.gramsPerPiece === undefined ? gramsPerPiece : undefined
      const ml = match.food.gramsPerMl === undefined ? gramsPerMl : undefined
      return {
        ...match,
        food: {
          ...match.food,
          ...(piece === undefined ? {} : { gramsPerPiece: piece }),
          ...(ml === undefined ? {} : { gramsPerMl: ml })
        },
        borrowed: { piece: piece !== undefined, ml: ml !== undefined }
      }
    }
  })

/** Whether a line states more grams than a name is believed for, as a pepper weighed by the hundred. */
const tooHeavy = ({ atMostG }: Food, { amount = Option.none(), grams = Option.none() }: NamedLine): boolean =>
  atMostG !== undefined && Option.exists(ingredientGrams({ amount, grams }), (stated) => stated > atMostG)

/**
 * The reference list with the estimates beside it. A food the list knows keeps its figures; an
 * estimate only fills in a weight it lacks, or stands where the list knows no food.
 */
export const withEstimates = (reference: FoodLookup, estimates: readonly EstimatedFood[]): FoodLookup => {
  const byKey = new Map(estimates.map((estimate) => [estimate.key, foodOf(estimate)]))
  return (line) => {
    const estimate = Option.fromUndefinedOr(
      foodKeys(line, reference)
        .map((key) => byKey.get(key))
        .find((food) => food !== undefined)
    )
    return Option.match(
      Option.filter(reference(line), ({ food }) => !tooHeavy(food, line)),
      {
        onNone: () =>
          Option.map(estimate, (food): FoodMatch => ({
            food,
            assumed: false,
            edibleShare: Option.none(),
            borrowed: { piece: false, ml: false }
          })),
        onSome: (match) => Option.some(completed(match, estimate))
      }
    )
  }
}

/** Whether a line lacks something an estimate could give: its food, or a weight for its unit. */
export const wantsEstimate = (ingredient: Ingredient, foods: FoodLookup): boolean => {
  const found = ingredientNutrition(ingredient, foods)
  return found._tag === "Uncounted" && (found.reason === "noFood" || found.reason === "noWeight")
}

/** One food to ask the model about, with what of its line says which food it is. */
export interface FoodQuestion {
  readonly key: FoodKey
  readonly name: string
  readonly note: Option.Option<string>
  readonly amount: Ingredient["amount"]
  /** The title of a Recipe that uses it: "chickpeas" in a hummus are likely dry. */
  readonly title: string
}

/** One ingredient line of a Recipe or of a suggestion. */
export interface IngredientUse {
  readonly title: string
  readonly ingredient: Ingredient
}

/** The foods these lines still want figures for, each asked once. */
export const foodQuestions = (uses: readonly IngredientUse[], reference: FoodLookup): readonly FoodQuestion[] => {
  const questions = new Map<FoodKey, FoodQuestion>()
  for (const { title, ingredient } of uses) {
    if (wantsEstimate(ingredient, reference)) {
      const [key] = foodKeys(ingredient, reference)
      if (!questions.has(key)) {
        questions.set(key, {
          key,
          name: ingredient.name,
          note: Option.fromUndefinedOr(ingredient.note),
          amount: ingredient.amount,
          title
        })
      }
    }
  }
  return [...questions.values()]
}

/** The pause before a food whose answer was refused or left out is asked about again. */
const pauses: readonly Duration.Duration[] = [Duration.hours(1), Duration.hours(12), Duration.days(3)]

/** When to ask again after `refused` refused answers; none once the food is given up. */
export const askAgain = (refused: number, now: DateTime.Utc): Option.Option<DateTime.Utc> =>
  Option.map(Option.fromUndefinedOr(pauses[refused - 1]), (pause) => DateTime.addDuration(now, pause))

const longestRest = Duration.hours(6)

/** How long to leave a model that did not answer `failures` times in a row. */
export const restAfter = (failures: number): Duration.Duration =>
  Duration.min(Duration.minutes(2 ** Math.min(failures, 16)), longestRest)

/** A food the figures are not sure of, with how many Recipes use it. */
export interface Gap {
  readonly key: FoodKey
  readonly name: string
  /** `unknown` has no figures; `estimated` is counted with the model's. */
  readonly status: "unknown" | "estimated"
  readonly recipes: number
}

/** The estimated and unknown foods of these Recipes, most used first. */
export const foodGaps = (
  recipes: readonly (readonly Ingredient[])[],
  reference: FoodLookup,
  foods: FoodLookup
): readonly Gap[] => {
  const gaps = new Map<FoodKey, Gap>()
  for (const ingredients of recipes) {
    const inThis = new Map<FoodKey, Omit<Gap, "recipes">>()
    for (const ingredient of ingredients) {
      const found = ingredientNutrition(ingredient, foods)
      const status =
        found._tag === "Uncounted"
          ? ("unknown" as const)
          : found.estimates.includes("modelEstimate")
            ? ("estimated" as const)
            : undefined
      if (status !== undefined) {
        const [key] = foodKeys(ingredient, reference)
        inThis.set(key, { key, name: ingredient.name, status })
      }
    }
    for (const [key, gap] of inThis) {
      gaps.set(key, { ...gap, recipes: (gaps.get(key)?.recipes ?? 0) + 1 })
    }
  }
  return [...gaps.values()].sort((left, right) => right.recipes - left.recipes || left.key.localeCompare(right.key))
}
