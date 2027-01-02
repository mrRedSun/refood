import { Option, Result, Schema } from "effect"
import { IsoDate } from "./Dates.ts"
import { MealPrepId, MealSlotId, RecipeId, RecipeRevisionId } from "./Ids.ts"
import {
  CoveredMeal,
  type FinishedDish,
  type MealPrep,
  type MealPrepContent,
  type MealPrepEdit,
  type MealPrepInput,
  MealPrepInvalid,
  MealPrepProblem,
  PrepDish,
  type PrepDishInput,
  type PrepStep
} from "./MealPrep.ts"
import { Servings } from "./Recipe.ts"
import { Eaters, Meal, sameEaters } from "./Records.ts"

// A MealPrep against the WeeklyPlan: whether what was written fits the meals it is for, and what
// changed in the plan since.

/** A planned meal as it is now. `revisionId` is none when its Recipe was deleted. */
export const PlannedMeal = Schema.Struct({
  slotId: MealSlotId,
  date: IsoDate,
  meal: Meal,
  recipeId: Schema.OptionFromNullOr(RecipeId),
  revisionId: Schema.OptionFromNullOr(RecipeRevisionId),
  servings: Servings,
  eatenBy: Eaters,
  state: Schema.Literals(["Uncooked", "Prepped", "Cooked"]),
  eaten: Schema.Boolean
})
export type PlannedMeal = typeof PlannedMeal.Type

export type PlannedMeals = ReadonlyMap<MealSlotId, PlannedMeal>

/** What writing a MealPrep is checked against. */
export interface PrepKitchen {
  readonly cookOn: IsoDate
  readonly meals: PlannedMeals
  /** The live Recipes the dishes and their meals name, with how many ingredients each lists. */
  readonly recipes: ReadonlyMap<RecipeId, { readonly revisionId: RecipeRevisionId; readonly ingredients: number }>
  /** Meals that another MealPrep still has to cook. */
  readonly elsewhere: ReadonlyMap<MealSlotId, MealPrepId>
}

/** The meals a dish is for, each once. */
export const mealsOfDish = (dish: Pick<PrepDish, "foods">): readonly MealSlotId[] => [
  ...new Set(dish.foods.flatMap((food) => food.meals.map(({ slotId }) => slotId)))
]

const Problem = MealPrepProblem.cases

/** A dish as it is kept, or the problems with it. */
const checkDish = (input: PrepDishInput, dish: number, kitchen: PrepKitchen) => {
  const problems: MealPrepProblem[] = []
  const covers: CoveredMeal[] = []
  let recipeId = Option.fromUndefinedOr(input.recipeId)
  for (const slotId of mealsOfDish(input)) {
    const meal = kitchen.meals.get(slotId)
    const other = kitchen.elsewhere.get(slotId)
    if (meal === undefined) {
      problems.push(Problem.MealNotFound.make({ dish, slotId }))
      continue
    }
    if (meal.eaten || meal.state !== "Uncooked") {
      problems.push(Problem.MealAlreadyMade.make({ dish, slotId }))
      continue
    }
    if (other !== undefined) {
      problems.push(Problem.MealInOtherPrep.make({ dish, slotId, mealPrepId: other }))
    }
    if (meal.date < kitchen.cookOn) {
      problems.push(Problem.MealBeforeCooking.make({ dish, slotId, date: meal.date }))
    }
    if (Option.isNone(meal.recipeId) || (Option.isSome(recipeId) && recipeId.value !== meal.recipeId.value)) {
      problems.push(Problem.OtherRecipe.make({ dish, slotId, recipeId: Option.getOrNull(meal.recipeId) }))
      continue
    }
    recipeId = meal.recipeId
    if (Option.isSome(meal.revisionId)) {
      covers.push({
        slotId,
        date: meal.date,
        meal: meal.meal,
        recipeId: meal.recipeId.value,
        revisionId: meal.revisionId.value,
        servings: meal.servings,
        eatenBy: meal.eatenBy
      })
    }
  }
  const recipe = Option.flatMap(recipeId, (id) => Option.fromUndefinedOr(kitchen.recipes.get(id)))
  if (Option.isSome(recipeId) && Option.isNone(recipe)) {
    problems.push(Problem.RecipeNotFound.make({ dish }))
  }
  // Without a Recipe there is no ingredient to count. One that could not be found is its own problem.
  const ingredients = Option.match(recipe, {
    onNone: () => (problems.length > 0 ? Infinity : 0),
    onSome: (found) => found.ingredients
  })
  const unknown = (input.finishing ?? [])
    .flatMap((step) => step.uses ?? [])
    .find((use) => use.ingredient >= ingredients)
  if (unknown !== undefined) {
    problems.push(Problem.UnknownIngredient.make({ dish, ingredient: unknown.ingredient, ingredients }))
  }
  input.foods.forEach((food, index) => {
    if (food.meals.length === 0 && food.extra === undefined) {
      problems.push(Problem.NothingMade.make({ dish, food: index }))
    }
    if (new Set(food.keeps.map(({ place }) => place)).size < food.keeps.length) {
      problems.push(Problem.PlaceTwice.make({ dish, food: index }))
    }
  })
  const kept: PrepDish = { ...input, recipeId }
  return { dish: kept, covers, problems }
}

/** What is wrong with the steps, given how many dishes there are. */
const checkSteps = (steps: readonly PrepStep[], dishes: number): readonly MealPrepProblem[] => {
  const served = new Set(steps.flatMap((step) => step.dishes))
  return [
    ...steps.flatMap((step, index) => [
      ...step.dishes.filter((dish) => dish >= dishes).map((dish) => Problem.UnknownDish.make({ step: index, dish })),
      ...[...(step.uses ?? []).flatMap((use) => use.fromStep ?? []), ...(step.waitsFor ?? [])]
        .filter((named) => named >= index)
        .map((named) => Problem.NotEarlier.make({ step: index, named })),
      ...(step.waitsFor ?? [])
        .filter((named) => named < index && steps[named]?.timer === undefined)
        .map((named) => Problem.NoTimer.make({ step: index, named }))
    ]),
    ...Array.from({ length: dishes }, (_, dish) => dish)
      .filter((dish) => !served.has(dish))
      .map((dish) => Problem.DishWithoutStep.make({ dish }))
  ]
}

/** A step names every dish that something goes into. */
const withUsedDishes = (step: PrepStep): PrepStep => ({
  ...step,
  dishes: [
    ...new Set([...step.dishes, ...(step.uses ?? []).flatMap((use) => use.dishes.map(({ dish }) => dish))])
  ].sort((left, right) => left - right)
})

const sameDish = Schema.toEquivalence(PrepDish)

/** What a MealPrep holds once it is written: its content and the meals it covers, as they are now. */
export interface WrittenPrep {
  readonly content: MealPrepContent
  readonly covers: readonly CoveredMeal[]
  readonly finished: readonly FinishedDish[]
}

const written = (
  content: MealPrepContent,
  covers: readonly CoveredMeal[],
  finished: readonly FinishedDish[],
  problems: readonly MealPrepProblem[]
): Result.Result<WrittenPrep, MealPrepInvalid> =>
  problems.length > 0 ? Result.fail(new MealPrepInvalid({ problems })) : Result.succeed({ content, covers, finished })

/** Checks the dishes together. A finished dish stays what it was, whatever became of its meals. */
const checkDishes = (
  inputs: readonly PrepDishInput[],
  kitchen: PrepKitchen,
  before: Pick<MealPrep, "content" | "covers" | "finished">
) => {
  const open = before.finished.flatMap((finished) => {
    const dish = before.content.dishes[finished.dish]
    return dish === undefined ? [] : [{ finished, dish }]
  })
  const finished: FinishedDish[] = []
  const seen = new Set<MealSlotId>()
  const checked = inputs.map((input, index) => {
    const at = open.findIndex(({ dish }) =>
      sameDish({ ...input, recipeId: Option.orElse(Option.fromUndefinedOr(input.recipeId), () => dish.recipeId) }, dish)
    )
    const [done] = at === -1 ? [] : open.splice(at, 1)
    const twice = mealsOfDish(input)
      .filter((slotId) => seen.has(slotId))
      .map((slotId) => Problem.MealTwice.make({ dish: index, slotId }))
    mealsOfDish(input).forEach((slotId) => seen.add(slotId))
    if (done === undefined) {
      const { covers, dish, problems } = checkDish(input, index, kitchen)
      return { dish, covers, problems: [...problems, ...twice] }
    }
    finished.push({ ...done.finished, dish: index })
    const own = mealsOfDish(done.dish)
    return { dish: done.dish, covers: before.covers.filter(({ slotId }) => own.includes(slotId)), problems: twice }
  })
  return {
    dishes: checked.map(({ dish }) => dish),
    covers: checked.flatMap(({ covers }) => covers),
    finished,
    problems: [
      ...checked.flatMap(({ problems }) => problems),
      ...open.map(({ dish }) => Problem.FinishedDishChanged.make({ name: dish.name }))
    ]
  }
}

/** A new MealPrep's content, or everything wrong with it. */
export const writeMealPrep = (
  input: MealPrepInput,
  kitchen: PrepKitchen
): Result.Result<WrittenPrep, MealPrepInvalid> => {
  const steps = input.steps.map(withUsedDishes)
  const { covers, dishes, problems } = checkDishes(input.dishes, kitchen, {
    content: { ...input, dishes: [] },
    covers: [],
    finished: []
  })
  return written({ ...input, dishes, steps }, covers, [], [...problems, ...checkSteps(steps, dishes.length)])
}

/**
 * A MealPrep's content after a change. Only a change that writes the dishes takes the plan as it is
 * now; any other leaves standing what the plan had when they were written.
 */
export const editMealPrep = (
  before: Pick<MealPrep, "content" | "covers" | "finished">,
  edit: MealPrepEdit,
  kitchen: PrepKitchen
): Result.Result<WrittenPrep, MealPrepInvalid> => {
  const { overview: oldOverview, ...old } = before.content
  const overview = edit.overview === undefined ? oldOverview : (edit.overview ?? undefined)
  const steps = edit.steps?.map(withUsedDishes) ?? old.steps
  const next =
    edit.dishes === undefined
      ? { dishes: old.dishes, covers: before.covers, finished: before.finished, problems: [] }
      : checkDishes(edit.dishes, kitchen, before)
  const content: MealPrepContent = {
    title: edit.title ?? old.title,
    ...(overview === undefined ? {} : { overview }),
    equipment: edit.equipment ?? old.equipment,
    storingMinutes: edit.storingMinutes ?? old.storingMinutes,
    dishes: next.dishes,
    steps
  }
  return written(content, next.covers, next.finished, [...next.problems, ...checkSteps(steps, next.dishes.length)])
}

/**
 * One way the plan differs from what a MealPrep was written for. `meal` is how it was then, and
 * `dish` whose meal it is. After a dish is finished, what its food was made from no longer matters,
 * but who is there to eat it does.
 */
export const PlanChange = Schema.TaggedUnion({
  MealRemoved: { dish: Schema.Int, meal: CoveredMeal },
  MealMoved: { dish: Schema.Int, meal: CoveredMeal, date: IsoDate, to: Meal },
  RecipeReplaced: { dish: Schema.Int, meal: CoveredMeal, recipeId: Schema.OptionFromNullOr(RecipeId) },
  /** The same Recipe, changed or deleted since. */
  RecipeChanged: { dish: Schema.Int, meal: CoveredMeal, deleted: Schema.Boolean },
  ServingsChanged: { dish: Schema.Int, meal: CoveredMeal, servings: Servings },
  EatersChanged: { dish: Schema.Int, meal: CoveredMeal, eatenBy: Eaters },
  /** Somebody made or ate the meal before the MealPrep got to it. */
  MadeBefore: { dish: Schema.Int, meal: CoveredMeal }
})
export type PlanChange = typeof PlanChange.Type

/** What of the plan differs from what the MealPrep was written for. */
export const planChanges = (
  { content, covers, finished }: Pick<MealPrep, "content" | "covers" | "finished">,
  meals: PlannedMeals
): readonly PlanChange[] =>
  content.dishes.flatMap((kept, dish) => {
    const own = mealsOfDish(kept)
    const done = finished.some((entry) => entry.dish === dish)
    return covers
      .filter(({ slotId }) => own.includes(slotId))
      .flatMap((meal): readonly PlanChange[] => {
        const now = meals.get(meal.slotId)
        if (now === undefined) {
          return [PlanChange.cases.MealRemoved.make({ dish, meal })]
        }
        if (!Option.contains(now.recipeId, meal.recipeId)) {
          return [PlanChange.cases.RecipeReplaced.make({ dish, meal, recipeId: now.recipeId })]
        }
        return [
          ...(now.date === meal.date && now.meal === meal.meal
            ? []
            : [PlanChange.cases.MealMoved.make({ dish, meal, date: now.date, to: now.meal })]),
          ...(done || Option.contains(now.revisionId, meal.revisionId)
            ? []
            : [PlanChange.cases.RecipeChanged.make({ dish, meal, deleted: Option.isNone(now.revisionId) })]),
          ...(now.servings === meal.servings
            ? []
            : [PlanChange.cases.ServingsChanged.make({ dish, meal, servings: now.servings })]),
          ...(sameEaters(now.eatenBy, meal.eatenBy)
            ? []
            : [PlanChange.cases.EatersChanged.make({ dish, meal, eatenBy: now.eatenBy })]),
          ...(!done && (now.eaten || now.state !== "Uncooked")
            ? [PlanChange.cases.MadeBefore.make({ dish, meal })]
            : [])
        ]
      })
  })
