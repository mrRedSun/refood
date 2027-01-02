// Putting the food of a MealPrep away: where each food goes, how long it keeps there, and what is
// told to the plan at the end. Pure.
import {
  type FinishDishes,
  type IsoDate,
  type MealPrepView,
  type PantryAmount,
  type PlannedMeal,
  type PrepFood,
  type PrepPlace,
  prepStorage
} from "@refood/domain"

/** A food the cook has put where it goes. */
export interface Placed {
  readonly dish: number
  readonly food: number
  readonly place: PrepPlace
}

export interface StoreRow {
  readonly dish: number
  /** The food's place in the dish, from 0. */
  readonly index: number
  readonly dishName: string
  readonly food: PrepFood
  readonly amount: PantryAmount
  readonly place: PrepPlace
  /** The other places it keeps in. */
  readonly elsewhere: readonly PrepPlace[]
  readonly keepsUntil: IsoDate
  /** The days of the meals it is for. */
  readonly meals: readonly IsoDate[]
  /** The meals it would spoil before, in this place. */
  readonly tooLateFor: readonly PlannedMeal[]
  readonly placed: boolean
}

const isFood =
  (dish: number, food: number) =>
  (entry: { readonly dish: number; readonly food: number }): boolean =>
    entry.dish === dish && entry.food === food

/** The foods of the dishes not finished yet, as they stand if the dishes are finished `today`. */
export const storeRows = (
  { mealPrep, meals }: Pick<MealPrepView, "mealPrep" | "meals">,
  placed: readonly Placed[],
  today: IsoDate
): readonly StoreRow[] => {
  const planned = new Map(meals.map((meal) => [meal.slotId, meal]))
  // A place the cook chose is the only one the food keeps in.
  const dishes = mealPrep.content.dishes.map((dish, at) => ({
    ...dish,
    foods: dish.foods.map((food, index) => {
      const chosen = placed.find(isFood(at, index))
      const keeps = food.keeps.filter(({ place }) => place === chosen?.place)
      return keeps.length === 0 ? food : { ...food, keeps }
    })
  }))
  const storage = prepStorage({ ...mealPrep, content: { ...mealPrep.content, dishes } }, planned, today)
  return storage.flatMap(({ dish, food: index, amount, place, keepsUntil, tooLateFor }) => {
    const entry = mealPrep.content.dishes[dish]
    const food = entry?.foods[index]
    if (entry === undefined || food === undefined || mealPrep.finished.some((done) => done.dish === dish)) return []
    const mealOf = (slotId: PlannedMeal["slotId"]) => planned.get(slotId) ?? []
    return [
      {
        dish,
        index,
        dishName: entry.name,
        food,
        amount,
        place,
        elsewhere: food.keeps.map((keeps) => keeps.place).filter((other) => other !== place),
        keepsUntil,
        meals: [...new Set(food.meals.flatMap(({ slotId }) => mealOf(slotId)).map(({ date }) => date))].toSorted(),
        tooLateFor: tooLateFor.flatMap(mealOf),
        placed: placed.some(isFood(dish, index))
      }
    ]
  })
}

/** Ticks a food where it goes, or takes the tick away. */
export const togglePlaced = (placed: readonly Placed[], row: StoreRow): readonly Placed[] => {
  const rest = placed.filter((entry) => !isFood(row.dish, row.index)(entry))
  return row.placed ? rest : [...rest, { dish: row.dish, food: row.index, place: row.place }]
}

/** Puts a food somewhere else, which ticks it too. */
export const placeIn = (placed: readonly Placed[], row: StoreRow, place: PrepPlace): readonly Placed[] => [
  ...placed.filter((entry) => !isFood(row.dish, row.index)(entry)),
  { dish: row.dish, food: row.index, place }
]

/** The dishes with every food in its place, and those that would stay not put away. */
export const putAway = (
  rows: readonly StoreRow[]
): { readonly done: readonly number[]; readonly left: readonly string[] } => {
  const dishes = [...new Set(rows.map(({ dish }) => dish))]
  const isDone = (dish: number) => rows.every((row) => row.dish !== dish || row.placed)
  return {
    done: dishes.filter(isDone),
    left: dishes
      .filter((dish) => !isDone(dish))
      .flatMap((dish) => rows.find((row) => row.dish === dish)?.dishName ?? [])
  }
}

/** What finishing tells the server: the dishes put away and where, and that the cooking is over. */
export const finishWith = (revisionId: FinishDishes["revisionId"], rows: readonly StoreRow[]): FinishDishes => ({
  revisionId,
  dishes: putAway(rows).done.map((dish) => ({
    dish,
    places: rows.filter((row) => row.dish === dish).map(({ index, place }) => ({ food: index, place }))
  })),
  end: true
})
