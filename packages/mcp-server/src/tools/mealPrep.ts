import type { PrepWithMeals } from "@refood/db"
import {
  AggregateVersion,
  dateInWords,
  excessFromStepAmounts,
  type FoodStorage,
  IsoDate,
  MealPrepEdit,
  MealPrepId,
  MealPrepInput,
  MealPrepSummary,
  MealPrepView,
  missingFromStepAmounts,
  mixedFoodUnits,
  PlanChange,
  strayDoneWhen,
  summarizeMealPrep,
  todayAt,
  viewMealPrep
} from "@refood/domain"
import { DateTime, Effect, Option, Schema } from "effect"
import { mealPrepCard } from "../Cards.ts"
import { type CallContext, defineTool, encoded, trusted, untrusted } from "../Tool.ts"

const correction = `Nothing was saved. Call again with every wrong field put right. Dishes, steps and ingredients are named by position, from 0. The smallest correct call: {"cookOn":"2027-01-03","title":"Sunday cooking","equipment":[{"name":"Big pot","count":1}],"storingMinutes":10,"dishes":[{"name":"Lentil soup","foods":[{"name":"Lentil soup","unit":"piece","meals":[{"slotId":"<id from get_weekly_plan>","quantity":2}],"keeps":[{"place":"fridge","days":3}]}]}],"steps":[{"title":"Simmer the soup","actions":[{"text":"Put everything in the pot."}],"minutes":10,"dishes":[0],"uses":[{"food":"lentils","dishes":[{"dish":0,"amount":{"quantity":200,"unit":"g"}}]}],"timer":{"name":"Soup","seconds":1800}}]}`

const CookOn = IsoDate.annotate({ description: "the day it is cooked" })

const day = (context: CallContext, date: IsoDate) => ({ date, when: dateInWords(context.locale, date) })

const ViewFields = Schema.Record(Schema.String, Schema.Json)

const encodedView = (view: MealPrepView) =>
  encoded(MealPrepView, view).pipe(Effect.flatMap(Schema.decodeUnknownEffect(ViewFields)), Effect.orDie)

const viewNow = ({ meals, prep }: PrepWithMeals) =>
  Effect.map(DateTime.now, (now) => viewMealPrep(prep, meals, todayAt(now)))

/** Words of a MealPrep that were written from outside content mark whoever reads them. */
const readOut = (preps: readonly PrepWithMeals[]): typeof trusted =>
  preps.some(({ prep }) => prep.origin === "outside") ? untrusted : trusted

/**
 * What the Member should hear of: food that would spoil first, and meals that come before the
 * cooking. What the chef should put right: a sign of being done that speaks of food its step leaves
 * unnamed.
 */
const warningsOf = (context: CallContext, { mealPrep, storage }: MealPrepView) => {
  const foodName = ({ dish, food }: FoodStorage) => mealPrep.content.dishes[dish]?.foods[food]?.name ?? ""
  const kept = storage.flatMap((entry) => [
    ...(entry.tooLateFor.length === 0
      ? []
      : [
          {
            warning: "does not keep until these meals",
            food: foodName(entry),
            place: entry.place,
            keepsUntil: day(context, entry.keepsUntil),
            slotIds: entry.tooLateFor
          }
        ]),
    ...(entry.missed.length === 0
      ? []
      : [{ warning: "is cooked after these meals", food: foodName(entry), slotIds: entry.missed }])
  ])
  const worded = strayDoneWhen(mealPrep.content).map(({ step, foods }) => ({
    warning:
      "doneWhen names food this step does not: name the pot and what is in it in the step, or speak of this step's food only",
    step,
    foods
  }))
  const mixed = mixedFoodUnits(mealPrep.content).map(({ food, units, steps }) => ({
    warning:
      "same food uses mixed units: use grams for weighed, cut or portioned solids and ml for liquids everywhere so totals and the ShoppingList stay consistent",
    food,
    units,
    steps
  }))
  const missingFrom = missingFromStepAmounts(mealPrep.content).map(({ step, food, fromStep, dishes }) => ({
    warning: "fromStep use is missing a per-dish amount: write how much each dish takes from the earlier step",
    step,
    food,
    fromStep,
    dishes
  }))
  const excessFrom = excessFromStepAmounts(mealPrep.content).map(({ fromStep, food, unit, made, taken, steps }) => ({
    warning: "fromStep amounts exceed what the earlier step made: check each dish's share against the source step",
    fromStep,
    food,
    unit,
    made,
    taken,
    steps
  }))
  return [...kept, ...worded, ...mixed, ...missingFrom, ...excessFrom]
}

/** What a write answers: what follows from it, since the writer knows what it wrote. */
const saved = (context: CallContext, found: PrepWithMeals) =>
  Effect.gen(function* () {
    const view = yield* viewNow(found)
    const { mealPrep, planChanges, timeline } = view
    const answer = {
      id: mealPrep.id,
      version: mealPrep.version,
      cookOn: day(context, mealPrep.cookOn),
      archived: Option.isSome(mealPrep.archivedAt),
      handsOnMinutes: timeline.handsOnMinutes,
      totalMinutes: timeline.totalMinutes,
      warnings: warningsOf(context, view),
      planChanges: yield* encoded(Schema.Array(PlanChange), planChanges)
    }
    return readOut([found])(answer, mealPrepCard(view))
  })

export const mealPrepTools = [
  defineTool({
    name: "create_meal_prep",
    description:
      "Saves a MealPrep: several dishes cooked on one day for planned meals of the days after it, for the Pantry, or both, as one merged sequence of steps for one cook. Amounts, times, what comes next and until when food keeps are worked out from it. A dish with `finishing` steps leaves its meals Prepped, one without leaves them Cooked. Nothing is marked or put into the Pantry until the cook finishes a dish in the app. The ShoppingList follows the steps' `uses` once it is made or updated.",
    input: Schema.Struct({ cookOn: CookOn, ...MealPrepInput.fields }),
    scopes: ["plan:write"],
    readOnly: false,
    correction,
    run: ({ cookOn, ...input }, context) =>
      Effect.flatMap(context.change(context.repositories.preps.create(input, cookOn)), (found) => saved(context, found))
  }),
  defineTool({
    name: "change_meal_prep",
    description:
      "Changes an active MealPrep you have read: its day, its content, or both. Each part given replaces that whole part, so send every dish or every step; parts left out stay. A dish that is already finished stays as it is written. Steps that read the same stay done.",
    input: Schema.Struct({
      id: MealPrepId,
      version: AggregateVersion,
      cookOn: Schema.optionalKey(CookOn),
      ...MealPrepEdit.fields
    }),
    scopes: ["plan:write"],
    readOnly: false,
    correction:
      "Nothing was saved. Call again with every wrong field put right, written as read_meal_prep answers them: leave out what is null there.",
    run: ({ id, version, ...change }, context) =>
      Effect.flatMap(context.change(context.repositories.preps.change(id, version, change)), (found) =>
        saved(context, found)
      )
  }),
  defineTool({
    name: "archive_meal_prep",
    description:
      "Ends a MealPrep as it is (`archived` true), which leaves the meals of its unfinished dishes uncooked, or takes an archived one up again where it was left (`archived` false). Finished dishes, their meals and their food stay either way.",
    input: Schema.Struct({ id: MealPrepId, archived: Schema.Boolean }),
    scopes: ["plan:write"],
    readOnly: false,
    run: ({ id, archived }, context) =>
      Effect.flatMap(
        context.change(archived ? context.repositories.preps.end(id) : context.repositories.preps.resume(id)),
        (found) => saved(context, found)
      )
  }),
  defineTool({
    name: "read_meal_prep",
    description:
      "One MealPrep, active or archived: its content, how far the cook is, where each food goes and until when it keeps, its meals as they are planned now, and `planChanges`, what the plan changed since it was written.",
    input: Schema.Struct({ id: MealPrepId }),
    scopes: ["plan:read"],
    readOnly: true,
    run: ({ id }, context) =>
      Effect.gen(function* () {
        const found = yield* context.repositories.preps.get(id)
        const view = yield* viewNow(found)
        const answer = {
          cookOn: day(context, found.prep.cookOn),
          ...(yield* encodedView(view)),
          mealDays: view.meals.map(({ date, slotId }) => ({ slotId, ...day(context, date) })),
          warnings: warningsOf(context, view)
        }
        return readOut([found])(answer, mealPrepCard(view))
      })
  }),
  defineTool({
    name: "find_meal_preps",
    description:
      "MealPreps by title or dish name: the active ones by day, or the archived ones, newest first. Archived ones are finished or ended, and can be read as an example for a new one.",
    input: Schema.Struct({
      status: Schema.Literals(["active", "archived"]),
      query: Schema.NullOr(Schema.Trim.check(Schema.isMaxLength(200))).annotate({
        description: "words that must all be in the title or the dish names; null for all"
      })
    }),
    scopes: ["plan:read"],
    readOnly: true,
    run: ({ status, query }, context) =>
      Effect.gen(function* () {
        const found = yield* context.repositories.preps.find({
          archived: status === "archived",
          words: (query ?? "").split(/\s+/u).filter((word) => word !== ""),
          limit: 20
        })
        const mealPreps = yield* encoded(
          Schema.Array(MealPrepSummary),
          found.map(({ meals, prep }) => summarizeMealPrep(prep, meals))
        )
        return readOut(found)({ mealPreps })
      })
  })
]
