import { Schema } from "effect"
import { IsoDate } from "./Dates.ts"
import {
  HouseholdId,
  MealPrepId,
  MealPrepRevisionId,
  MealSlotId,
  PantryItemId,
  RecipeId,
  RecipeRevisionId
} from "./Ids.ts"
import { FinishingSteps } from "./Meals.ts"
import { PantryAmount } from "./Pantry.ts"
import { FoodName } from "./PantryNames.ts"
import { Amount, PositiveQuantity } from "./Quantity.ts"
import { Heat, LongText, Minutes, RecipeOrigin, Servings, ShortText } from "./Recipe.ts"
import { Eaters, Meal } from "./Records.ts"
import { AggregateVersion } from "./Version.ts"

// A MealPrep: several dishes cooked on one day for the meals of the days after it. Dishes and steps
// name each other by position, counted from 0, as a Recipe's steps name its ingredients. What
// follows from the rest is never written down: how much is made, how long it all takes, what comes
// next and until when food keeps are worked out in `MealPrepCooking.ts`.

const list = <S extends Schema.Top>(item: S, least: number, most: number) =>
  Schema.Array(item).check(Schema.isMinLength(least), Schema.isMaxLength(most))

const Position = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const Quantity = PositiveQuantity.check(Schema.isBetween({ minimum: 0.001, maximum: 1_000_000 }))

/** Where food a MealPrep makes is put. */
export const PrepPlace = Schema.Literals(["fridge", "freezer", "pantry"])
export type PrepPlace = typeof PrepPlace.Type

/** One place food keeps in, and for how many days after it was cooked. */
export const Keeps = Schema.Struct({
  place: PrepPlace,
  days: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 730 }))
})
export type Keeps = typeof Keeps.Type

/**
 * One food a dish leaves, stored on its own. Each of its meals gets its share, and `extra` is what is
 * left for no meal yet. Portions count as pieces.
 */
export const PrepFood = Schema.Struct({
  name: FoodName.annotate({
    description: "its name in the Pantry, such as 'Lentil soup' or 'Breaded schnitzels, raw'"
  }),
  unit: PantryAmount.fields.unit.annotate({ description: "g, ml, or piece, which also counts portions" }),
  meals: list(Schema.Struct({ slotId: MealSlotId, quantity: Quantity }), 0, 21).annotate({
    description: "the planned meals it is for, and how much of it each gets"
  }),
  extra: Schema.optionalKey(
    Quantity.annotate({ description: "what is made on top for no planned meal; only when a Member agreed to extra" })
  ),
  keeps: list(Keeps, 1, 3).annotate({
    description: "the places it can go, the best one first, and how many days it keeps in each"
  }),
  howToUse: Schema.optionalKey(
    ShortText.annotate({ description: "how to reheat or use it, thawing included, in one short line" })
  ),
  containers: Schema.optionalKey(
    Schema.Struct({
      together: ShortText.annotate({ description: "in as few containers as possible, such as '2: curry and rice'" }),
      apart: Schema.optionalKey(ShortText.annotate({ description: "one portion in each, when that makes sense" }))
    })
  )
})
export type PrepFood = typeof PrepFood.Type

const dishFields = {
  name: ShortText,
  foods: list(PrepFood, 1, 8),
  finishing: Schema.optionalKey(
    FinishingSteps.annotate({
      description:
        "how to finish its meals on their day, when they need more than reheating; `uses` counts the Recipe's ingredients from 0, with amounts for the Recipe's own servings"
    })
  ),
  minutesOnTheDay: Schema.optionalKey(
    Minutes.annotate({ description: "how long reheating or finishing takes before it is on the table" })
  ),
  doneAhead: Schema.optionalKey(
    ShortText.annotate({ description: "what is already done to it, such as 'Seasoned, pounded and breaded'" })
  ),
  differs: Schema.optionalKey(
    LongText.annotate({ description: "what is done differently from the Recipe, and why; left out when nothing is" })
  )
}

/**
 * One dish of a MealPrep. Its meals are those its foods are for. They end Prepped when the dish has
 * `finishing` steps and Cooked when it has none.
 */
export const PrepDish = Schema.Struct({ ...dishFields, recipeId: Schema.OptionFromNullOr(RecipeId) })
export type PrepDish = typeof PrepDish.Type

/** A dish as a writer states it. The Recipe of a dish with meals is theirs, so it can be left out. */
export const PrepDishInput = Schema.Struct({
  ...dishFields,
  recipeId: Schema.optionalKey(
    RecipeId.annotate({ description: "only for a dish no planned meal is for: the Recipe it follows, if any" })
  )
})
export type PrepDishInput = typeof PrepDishInput.Type

/** One food that goes in at a step: bought or at home, or made by an earlier step. */
export const PrepUse = Schema.Struct({
  food: FoodName.annotate({
    description:
      "the ingredient's name as its Recipe writes it, so that the ShoppingList adds it up; use one unit for the same food across the MealPrep (grams for weighed, cut or portioned solids, ml for liquids; pieces only for whole items not cut; spoons only for small amounts of spices and sauces)"
  }),
  fromStep: Schema.optionalKey(
    Position.annotate({
      description:
        "the earlier step that made it, such as chopped onion; it is not bought again. Still write each dish's `amount` in `dishes`, and never draw more in total than that step made"
    })
  ),
  dishes: list(Schema.Struct({ dish: Position, amount: Schema.optionalKey(Amount) }), 1, 20).annotate({
    description:
      "how much of it goes into each dish; give each dish's `amount` for `fromStep` uses too, in consistent units (grams for solids, ml for liquids)"
  }),
  note: Schema.optionalKey(ShortText.annotate({ description: "such as 'finely chopped' or 'juice only'" }))
})
export type PrepUse = typeof PrepUse.Type

/** The longest any timer runs: two days. */
export const longestTimerSeconds = 172_800

/** Cooking that goes on by itself once its step is done, while the cook does the next ones. */
export const PrepTimer = Schema.Struct({
  name: ShortText,
  seconds: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: longestTimerSeconds })),
  where: Schema.optionalKey(ShortText.annotate({ description: "such as 'Big pot, back burner'" })),
  atEnd: Schema.optionalKey(
    ShortText.annotate({ description: "what to do when it ends, such as 'Take the chicken out of the oven'" })
  )
})
export type PrepTimer = typeof PrepTimer.Type

/** One thing to do in a step. Its timer is for what the cook stands by, such as frying an onion. */
export const PrepAction = Schema.Struct({
  text: LongText,
  timerSeconds: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: longestTimerSeconds })))
})
export type PrepAction = typeof PrepAction.Type

/**
 * One step of a MealPrep, for one dish or several. `minutes` is the cook's own work. A `timer` starts
 * when the step is done and runs beside the next ones, until a step that waits for it.
 */
export const PrepStep = Schema.Struct({
  section: Schema.optionalKey(
    ShortText.annotate({ description: "a heading that starts here and holds until the next one" })
  ),
  title: ShortText,
  actions: list(PrepAction, 1, 20).annotate({ description: "what to do, one short sentence or two in each" }),
  minutes: Minutes.annotate({ description: "how long the cook works on it, without the timer" }),
  dishes: list(Position, 1, 20).annotate({ description: "the dishes it is for, counted from 0" }),
  uses: Schema.optionalKey(list(PrepUse, 0, 60)),
  heat: Schema.optionalKey(Heat),
  doneWhen: Schema.optionalKey(LongText),
  timer: Schema.optionalKey(PrepTimer),
  waitsFor: Schema.optionalKey(
    list(Position, 0, 20).annotate({ description: "earlier steps whose timers must have ended before this one starts" })
  ),
  note: Schema.optionalKey(ShortText)
})
export type PrepStep = typeof PrepStep.Type

export const Equipment = Schema.Struct({
  name: ShortText,
  count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))
})
export type Equipment = typeof Equipment.Type

const contentFields = {
  title: ShortText,
  overview: Schema.optionalKey(
    LongText.annotate({ description: "what gets made and how the cooking goes, before the first step" })
  ),
  equipment: list(Equipment, 0, 40),
  storingMinutes: Minutes.annotate({ description: "how long putting everything away takes after the last step" }),
  steps: list(PrepStep, 1, 80)
}

/** What a writer says of a MealPrep. */
export const MealPrepInput = Schema.Struct({ ...contentFields, dishes: list(PrepDishInput, 1, 20) })
export type MealPrepInput = typeof MealPrepInput.Type

/** A change to a MealPrep: each part given replaces that part, and the others stay. */
export const MealPrepEdit = Schema.Struct({
  title: Schema.optionalKey(contentFields.title),
  overview: Schema.optionalKey(Schema.NullOr(LongText)),
  equipment: Schema.optionalKey(contentFields.equipment),
  storingMinutes: Schema.optionalKey(contentFields.storingMinutes),
  dishes: Schema.optionalKey(MealPrepInput.fields.dishes),
  steps: Schema.optionalKey(contentFields.steps)
})
export type MealPrepEdit = typeof MealPrepEdit.Type

/** The content of one MealPrepRevision. Its words are data, whoever wrote them. */
export const MealPrepContent = Schema.Struct({ ...contentFields, dishes: list(PrepDish, 1, 20) })
export type MealPrepContent = typeof MealPrepContent.Type

/** A covered meal as the plan had it when the MealPrep was written. */
export const CoveredMeal = Schema.Struct({
  slotId: MealSlotId,
  date: IsoDate,
  meal: Meal,
  recipeId: RecipeId,
  /** The Recipe's revision the dish was written from, which finishing steps count ingredients of. */
  revisionId: RecipeRevisionId,
  servings: Servings,
  eatenBy: Eaters
})
export type CoveredMeal = typeof CoveredMeal.Type

/** A dish that was cooked: on which day, and the Pantry food it became, in the order of its foods. */
export const FinishedDish = Schema.Struct({
  dish: Position,
  cookedOn: IsoDate,
  stored: Schema.Array(Schema.Struct({ pantryItemId: PantryItemId, place: PrepPlace }))
})
export type FinishedDish = typeof FinishedDish.Type

/** A step's timer once it was started. `seconds` is its whole length, as the cook last set it. */
export const PrepClock = Schema.Struct({
  step: Position,
  seconds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  state: Schema.TaggedUnion({
    Running: { endsAt: Schema.DateTimeUtcFromString },
    Paused: { secondsLeft: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }
  })
})
export type PrepClock = typeof PrepClock.Type

/** How far the cook is through the steps, shared by every device of the Household. */
export const PrepProgress = Schema.Struct({ done: Schema.Array(Position), timers: Schema.Array(PrepClock) })
export type PrepProgress = typeof PrepProgress.Type

export const noProgress: PrepProgress = { done: [], timers: [] }

/**
 * Cooking ahead for a Household's planned meals, for its Pantry, or both, in one go. It is archived
 * once every dish is finished, or when somebody ends it earlier, and can be continued from there.
 */
export const MealPrep = Schema.Struct({
  id: MealPrepId,
  householdId: HouseholdId,
  /** The day it is planned for. */
  cookOn: IsoDate,
  revisionId: MealPrepRevisionId,
  content: MealPrepContent,
  origin: RecipeOrigin,
  covers: Schema.Array(CoveredMeal),
  finished: Schema.Array(FinishedDish),
  progress: PrepProgress,
  archivedAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  version: AggregateVersion
})
export type MealPrep = typeof MealPrep.Type

/** One thing wrong with what was written of a MealPrep. Positions count from 0. */
export const MealPrepProblem = Schema.TaggedUnion({
  MealNotFound: { dish: Schema.Int, slotId: MealSlotId },
  /** The meal's food is already made, or eaten. */
  MealAlreadyMade: { dish: Schema.Int, slotId: MealSlotId },
  MealTwice: { dish: Schema.Int, slotId: MealSlotId },
  MealInOtherPrep: { dish: Schema.Int, slotId: MealSlotId, mealPrepId: MealPrepId },
  MealBeforeCooking: { dish: Schema.Int, slotId: MealSlotId, date: IsoDate },
  /** The meals of a dish do not share one Recipe, or not the one it names. */
  OtherRecipe: { dish: Schema.Int, slotId: MealSlotId, recipeId: Schema.NullOr(RecipeId) },
  RecipeNotFound: { dish: Schema.Int },
  NothingMade: { dish: Schema.Int, food: Schema.Int },
  PlaceTwice: { dish: Schema.Int, food: Schema.Int },
  UnknownIngredient: { dish: Schema.Int, ingredient: Schema.Int, ingredients: Schema.Int },
  DishWithoutStep: { dish: Schema.Int },
  UnknownDish: { step: Schema.Int, dish: Schema.Int },
  /** `named` is not an earlier step. */
  NotEarlier: { step: Schema.Int, named: Schema.Int },
  NoTimer: { step: Schema.Int, named: Schema.Int },
  /** A dish that is already finished was left out or written differently. */
  FinishedDishChanged: { name: Schema.String }
})
export type MealPrepProblem = typeof MealPrepProblem.Type

/** What was written does not hold together. It lists everything wrong, so one correction can do. */
export class MealPrepInvalid extends Schema.TaggedError<MealPrepInvalid>()(
  "MealPrepInvalid",
  { problems: Schema.Array(MealPrepProblem) },
  { httpApiStatus: 422 }
) {}

/** The MealPrep is finished or ended, so nothing in it changes until it is continued. */
export class MealPrepArchived extends Schema.TaggedError<MealPrepArchived>()(
  "MealPrepArchived",
  {},
  { httpApiStatus: 409 }
) {}

/** A part was named that the MealPrep does not have, or a place its food does not keep in. */
export class MealPrepPartNotFound extends Schema.TaggedError<MealPrepPartNotFound>()(
  "MealPrepPartNotFound",
  { part: Schema.Literals(["step", "timer", "dish", "food", "place"]) },
  { httpApiStatus: 404 }
) {}

/** Food cannot have been cooked on a day still to come. */
export class CookedInFuture extends Schema.TaggedError<CookedInFuture>()(
  "CookedInFuture",
  {},
  { httpApiStatus: 422 }
) {}
