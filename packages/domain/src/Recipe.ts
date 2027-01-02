import { Schema } from "effect"
import { Confidence } from "./Confidence.ts"
import { Locale } from "./Locale.ts"
import { NutritionPer100g } from "./Nutrition.ts"
import { Amount, PositiveQuantity } from "./Quantity.ts"

const Name = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(200))

/** A short line of a Recipe's text: a preparation note, a group heading, a step's title, one piece of equipment. */
export const ShortText = Name
/** A paragraph of a Recipe's text: the description, a tip, how to store it, how to tell a step is done. */
export const LongText = Schema.NonEmptyString.check(Schema.isMaxLength(1000))

const lines = <S extends Schema.Top>(item: S, most: number) => Schema.Array(item).check(Schema.isMaxLength(most))

/** Minutes of work or waiting. */
export const Minutes = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

/**
 * One ingredient line of a Recipe.
 *
 * - `amount` is what a reader is shown and what scales: pieces for what is counted, else grams for
 *   solids and millilitres for liquids (`toKitchenAmount`). Every ingredient the chef writes has
 *   one. An import keeps a source amount it cannot convert, and none where the source gave none.
 * - `confidence` is none when a page stated the amount or a Member typed it.
 * - `grams` is the weight the amount stands for, needed when the amount is not a mass (2 eggs) and
 *   the ingredient has nutrition. Without it the ingredient cannot be counted in a macro total. It
 *   has the same bounds as a typed quantity.
 * - `note` is how to prepare it ("finely diced"), `group` the part of the dish it belongs to ("For
 *   the sauce"), and `asWritten` the source's own words for a converted amount.
 *
 * The keys added after the first release are optional, so earlier revisions still decode.
 */
export const Ingredient = Schema.Struct({
  name: Name,
  amount: Schema.OptionFromNullOr(Amount),
  confidence: Schema.OptionFromNullOr(Confidence),
  grams: Schema.OptionFromNullOr(PositiveQuantity.check(Schema.isBetween({ minimum: 0.001, maximum: 1_000_000 }))),
  nutrition: Schema.OptionFromNullOr(NutritionPer100g),
  note: Schema.optionalKey(ShortText),
  group: Schema.optionalKey(ShortText),
  optional: Schema.optionalKey(Schema.Boolean),
  substitutes: Schema.optionalKey(lines(ShortText, 10)),
  asWritten: Schema.optionalKey(ShortText)
})
export type Ingredient = typeof Ingredient.Type

/**
 * The heat a step is cooked at. An air fryer is an `Oven` with its `appliance`, so content written
 * with one still reads, as an oven, where that key is not known.
 */
export const Heat = Schema.TaggedUnion({
  Hob: { level: Schema.Literals(["low", "mediumLow", "medium", "mediumHigh", "high"]) },
  Oven: {
    celsius: Schema.Int.check(Schema.isBetween({ minimum: 30, maximum: 300 })),
    appliance: Schema.optionalKey(
      Schema.Literals(["airFryer"]).annotate({
        description: "airFryer when the step cooks in an air fryer; left out for an oven"
      })
    )
  }
})
export type Heat = typeof Heat.Type

/** Whether a step cooks in an air fryer. */
export const inAirFryer = (heat: Heat | undefined): boolean => heat?._tag === "Oven" && heat.appliance === "airFryer"

/**
 * One ingredient that goes in at a step. `ingredient` is its position in the Recipe's
 * `ingredients`, counted from 0, so a translation of the names leaves it right. `amount` is how much
 * of it goes in here.
 */
export const StepUse = Schema.Struct({
  ingredient: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  amount: Schema.optionalKey(Amount)
})
export type StepUse = typeof StepUse.Type

/** The most steps of a Recipe that say why. A reason on every step is one nobody reads. */
export const maxStepReasons = 3

/**
 * One step of a method. `timerSeconds` is how long the step takes, which a CookingSession can start
 * inline, `doneWhen` how to tell it is done, and `handsOn` whether the cook works through it or
 * mostly waits. `why` is the reason for a choice a home cook may not know. An older step says
 * neither.
 */
export const RecipeStep = Schema.Struct({
  text: Schema.NonEmptyString.check(Schema.isMaxLength(4000)),
  timerSeconds: Schema.OptionFromNullOr(Schema.Int.check(Schema.isGreaterThan(0))),
  title: Schema.optionalKey(ShortText),
  uses: Schema.optionalKey(lines(StepUse, 100)),
  heat: Schema.optionalKey(Heat),
  doneWhen: Schema.optionalKey(LongText),
  why: Schema.optionalKey(
    ShortText.annotate({
      description: `why the step is done so, in one short sentence that does not repeat it, only where a home cook may not know; at most ${String(maxStepReasons)} steps of a Recipe have one`
    })
  ),
  handsOn: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "true when the cook works through the step, false when the dish mostly cooks, bakes or rests by itself; the minutes of the true steps add up to about prepMinutes"
    })
  )
})
export type RecipeStep = typeof RecipeStep.Type

/** How many servings a Recipe makes. */
export const Servings = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })).pipe(Schema.brand("Servings"))
export type Servings = typeof Servings.Type

/**
 * Where a RecipeRevision's words came from: a Member, the chef in a turn that read nothing from
 * outside, or outside. Only an `outside` Recipe marks a turn that reads it.
 */
export const RecipeOrigin = Schema.Literals(["member", "chef", "outside"])
export type RecipeOrigin = typeof RecipeOrigin.Type

const originRank: Readonly<Record<RecipeOrigin, number>> = { member: 0, chef: 1, outside: 2 }

/** The origin of words that mix both: outside wins over the chef, and the chef over a Member. */
export const mixedOrigin = (...origins: readonly RecipeOrigin[]): RecipeOrigin =>
  origins.reduce<RecipeOrigin>((worst, origin) => (originRank[origin] > originRank[worst] ? origin : worst), "member")

/**
 * The content of one RecipeRevision, written in its canonical language. A reader in the other
 * language gets a cached translation of the text fields; amounts, units and ids stay structured.
 */
export const RecipeContent = Schema.Struct({
  title: Name,
  locale: Locale,
  servings: Servings,
  ingredients: Schema.Array(Ingredient),
  steps: Schema.Array(RecipeStep),
  description: Schema.optionalKey(LongText),
  prepMinutes: Schema.optionalKey(Minutes),
  cookMinutes: Schema.optionalKey(Minutes),
  totalMinutes: Schema.optionalKey(Minutes),
  /** Tools and pans, with their sizes: "frying pan, 28 cm". */
  equipment: Schema.optionalKey(lines(ShortText, 30)),
  tips: Schema.optionalKey(lines(LongText, 20)),
  /** How to store and reheat it. */
  storage: Schema.optionalKey(LongText)
}).check(
  Schema.makeFilter(
    ({ ingredients, steps }) =>
      steps.every((step) => (step.uses ?? []).every((use) => use.ingredient < ingredients.length)) ||
      "a step uses an ingredient the recipe does not list"
  ),
  Schema.makeFilter(
    ({ steps }) =>
      steps.filter((step) => step.why !== undefined).length <= maxStepReasons ||
      `at most ${String(maxStepReasons)} steps may say why`
  )
)
export type RecipeContent = typeof RecipeContent.Type
