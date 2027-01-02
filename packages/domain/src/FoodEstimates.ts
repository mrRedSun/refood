import { DateTime, Duration, Option, Schema } from "effect"
import { allWords, Food, type FoodLookup, type FoodMatch, identityOfNote, isFiller, type NamedLine } from "./Foods.ts"
import { ingredientGrams, ingredientNutrition } from "./Macros.ts"
import { NutritionPer100g } from "./Nutrition.ts"
import type { Ingredient } from "./Recipe.ts"
import { clipText } from "./Text.ts"

// What is known of a food beyond the reference list: the model's estimate of one it does not know,
// or lacks a weight for. Pure: which line asks for what, what of an answer is believed, and when a
// food is asked about again.

/** The key a food's estimate is kept under, one per food and never per Recipe. */
export const FoodKey = Schema.NonEmptyString.pipe(Schema.brand("FoodKey"))
export type FoodKey = typeof FoodKey.Type

/** The longest name sent to the model or kept. */
const longestName = 100

/** One food to ask the model about: its key, and the only text of it that leaves refood. */
export interface FoodQuestion {
  readonly key: FoodKey
  readonly name: string
}

/** Whether a line states more grams than a name is believed for, as a pepper weighed by the hundred. */
const tooHeavy = ({ atMostG }: Food, { amount = Option.none(), grams = Option.none() }: NamedLine): boolean =>
  atMostG !== undefined && Option.exists(ingredientGrams({ amount, grams }), (stated) => stated > atMostG)

const knownTo = (reference: FoodLookup, line: NamedLine): Option.Option<FoodMatch> =>
  Option.filter(reference(line), ({ food }) => !tooHeavy(food, line))

/**
 * Which food a line asks about. A food the list knows is asked about by the list's own names, and
 * only for a weight it lacks. Any other is asked about by the line's name and the words of its note
 * that say a state or a percentage; the rest of a note is the Recipe's text, and stays.
 */
export const foodSubject = (line: NamedLine, reference: FoodLookup): FoodQuestion =>
  Option.match(knownTo(reference, line), {
    onSome: ({ food }) => ({ key: FoodKey.make(`#${food.id}`), name: `${food.en[0]} / ${food.uk[0]}` }),
    onNone: () => {
      const name = line.name.trim()
      const states = [...new Set(identityOfNote(line.note))].sort()
      const words = allWords(name)
        .filter((word) => !isFiller(word))
        .sort()
      const key = [words.join(" ") || name.toLowerCase(), ...states].join(" | ")
      const asked = states.length === 0 ? name : `${name} (${states.join(", ")})`
      return {
        key: FoodKey.make(clipText(key, longestName, { measure: "utf16" })),
        name: clipText(asked, longestName, { measure: "utf16" })
      }
    }
  })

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
 * A Household's own figures for a food, which a Member gave from an ingredient's detail. They count
 * for that Household only, before the reference list and any estimate.
 */
export const CorrectedFood = Schema.Struct({
  key: FoodKey,
  /** The name as the line wrote it where the Member corrected it, for reading. */
  name: Schema.NonEmptyString,
  figures: FoodFigures
})
export type CorrectedFood = typeof CorrectedFood.Type

/**
 * Whether the energy is about what 4 kcal per gram of protein and carbohydrate and 9 per gram of fat
 * give, and 100 g holds no more than 100 g of them. Fibre lowers the energy and alcohol and acids
 * raise it, so the margin is wide.
 */
const agrees = ({ kcal, proteinG, fatG, carbsG }: NutritionPer100g): boolean => {
  const sum = 4 * proteinG + 9 * fatG + 4 * carbsG
  return (
    proteinG + fatG + carbsG <= 101 && kcal >= Math.min(sum - 30, sum * 0.6) && kcal <= sum + Math.max(30, sum * 0.2)
  )
}

/** What the model said of one food, before any of it is believed. */
export interface RawEstimate {
  readonly kcal: number | null
  readonly proteinG: number | null
  readonly fatG: number | null
  readonly carbsG: number | null
  readonly gramsPerPiece: number | null
  readonly gramsPerMl: number | null
  readonly negligible: boolean
}

export type Verdict =
  | { readonly _tag: "Accepted"; readonly figures: FoodFigures }
  | {
      readonly _tag: "Refused"
      /** No answer or no figures, a value outside what 100 g can hold, or energy that does not add up. */
      readonly reason: "noFigures" | "impossible" | "energyMismatch"
    }

const decodePer100g = Schema.decodeUnknownOption(NutritionPer100g)
const within = (value: number | null, least: number, most: number): number | null =>
  value !== null && value >= least && value <= most ? value : null

/** What of an answer is believed. A weight outside what one piece or 1 ml can be is left out. */
export const judgeEstimate = (answer: Option.Option<RawEstimate>): Verdict => {
  const refused = (reason: "noFigures" | "impossible" | "energyMismatch"): Verdict => ({ _tag: "Refused", reason })
  if (Option.isNone(answer)) {
    return refused("noFigures")
  }
  const { kcal, proteinG, fatG, carbsG, gramsPerPiece, gramsPerMl, negligible } = answer.value
  if (kcal === null || proteinG === null || fatG === null || carbsG === null) {
    return refused("noFigures")
  }
  return Option.match(decodePer100g({ kcal, proteinG, fatG, carbsG }), {
    onNone: () => refused("impossible"),
    onSome: (per100g) =>
      agrees(per100g)
        ? {
            _tag: "Accepted",
            figures: {
              per100g,
              gramsPerPiece: within(gramsPerPiece, 0.1, 5000),
              gramsPerMl: within(gramsPerMl, 0.1, 2),
              negligible
            }
          }
        : refused("energyMismatch")
  })
}

const foodOf = ({ key, name, figures }: EstimatedFood, source: Food["source"] = { _tag: "Estimate" }): Food =>
  Food.make({
    id: key,
    source,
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

/**
 * The reference list with the estimates beside it. A food the list knows keeps its figures; an
 * estimate only fills in a weight it lacks, or stands where the list knows no food.
 */
export const withEstimates = (reference: FoodLookup, estimates: readonly EstimatedFood[]): FoodLookup => {
  const byKey = new Map(estimates.map((estimate) => [estimate.key, foodOf(estimate)] as const))
  return (line) => {
    const estimate = Option.fromUndefinedOr(byKey.get(foodSubject(line, reference).key))
    return Option.match(knownTo(reference, line), {
      onNone: () =>
        Option.map(estimate, (food): FoodMatch => ({
          food,
          assumed: false,
          edibleShare: Option.none(),
          borrowed: { piece: false, ml: false }
        })),
      onSome: (match) => Option.some(completed(match, estimate))
    })
  }
}

/**
 * `foods` with a Household's corrections before it. A corrected food is counted with the Member's
 * figures alone; what the list knew of its edible part still applies, since the figures are for
 * what is eaten.
 */
export const withCorrections = (
  reference: FoodLookup,
  foods: FoodLookup,
  corrections: readonly CorrectedFood[]
): FoodLookup => {
  if (corrections.length === 0) {
    return foods
  }
  const byKey = new Map(corrections.map((corrected) => [corrected.key, foodOf(corrected, { _tag: "Household" })]))
  return (line) => {
    const corrected = byKey.get(foodSubject(line, reference).key)
    if (corrected === undefined) {
      return foods(line)
    }
    const known = knownTo(reference, line)
    return Option.some({
      food: corrected,
      assumed: false,
      edibleShare: Option.flatMap(known, (match) => match.edibleShare),
      borrowed: { piece: false, ml: false }
    })
  }
}

/** Why a Member's figures are not kept: a value 100 g cannot hold, or energy that does not add up. */
export type CorrectionRefused = "impossible" | "energyMismatch"

/** A Member's figures as they are kept, or why not: the same checks as an estimate. */
export const judgeCorrection = (
  figures: FoodFigures
):
  | { readonly _tag: "Accepted"; readonly figures: FoodFigures }
  | { readonly _tag: "Refused"; readonly reason: CorrectionRefused } => {
  const verdict = judgeEstimate(Option.some({ ...figures.per100g, ...figures }))
  return verdict._tag === "Accepted"
    ? { _tag: "Accepted", figures: { ...verdict.figures, negligible: figures.negligible } }
    : { _tag: "Refused", reason: verdict.reason === "energyMismatch" ? "energyMismatch" : "impossible" }
}

/** Whether a line lacks something an estimate could give: its food, or a weight for its unit. */
export const wantsEstimate = (ingredient: Ingredient, foods: FoodLookup): boolean => {
  const found = ingredientNutrition(ingredient, foods)
  return found._tag === "Uncounted" && (found.reason === "noFood" || found.reason === "noWeight")
}

/** The foods these lines still want figures for, each asked once. */
export const foodQuestions = (ingredients: readonly Ingredient[], reference: FoodLookup): readonly FoodQuestion[] => {
  const questions = new Map<FoodKey, FoodQuestion>()
  for (const ingredient of ingredients) {
    if (wantsEstimate(ingredient, reference)) {
      const question = foodSubject(ingredient, reference)
      if (!questions.has(question.key)) {
        questions.set(question.key, question)
      }
    }
  }
  return [...questions.values()]
}

/** The pauses before a food whose answer was refused is asked about again; the last one repeats. */
const pauses = [Duration.hours(1), Duration.hours(12), Duration.days(3)] as const
const longestPause = Duration.days(30)

/** When to ask again after `refused` refused answers. */
export const askAgain = (refused: number, now: DateTime.Utc): DateTime.Utc =>
  DateTime.addDuration(now, pauses[refused - 1] ?? longestPause)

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
        const { key } = foodSubject(ingredient, reference)
        inThis.set(key, { key, name: ingredient.name, status })
      }
    }
    for (const [key, gap] of inThis) {
      gaps.set(key, { ...gap, recipes: (gaps.get(key)?.recipes ?? 0) + 1 })
    }
  }
  return [...gaps.values()].sort((left, right) => right.recipes - left.recipes || left.key.localeCompare(right.key))
}
