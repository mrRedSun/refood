import {
  HouseholdId,
  IsoDate,
  MealPrep,
  MealPrepId,
  MealPrepInput,
  MealPrepRevisionId,
  MealSlotId,
  noProgress,
  type PlannedMeal,
  RecipeId,
  RecipeRevisionId,
  Servings,
  summarizeMealPrep,
  viewMealPrep,
  writeMealPrep,
  type MealPrepSummary,
  type MealPrepView,
  type PrepProgress
} from "@refood/domain"
import { DateTime, Option, Result, Schema } from "effect"
import { ids } from "./fixtures.ts"

const uuid = (last: string) => `0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d${last}`
const day = (text: string) => IsoDate.make(text)

export const prepId = MealPrepId.make(uuid("ac01"))
export const sunday = day("2027-01-03")

const meal = (last: string, date: string, recipe: string): PlannedMeal => ({
  slotId: MealSlotId.make(uuid(last)),
  date: day(date),
  meal: "dinner",
  recipeId: Option.some(RecipeId.make(uuid(`a${recipe}`))),
  revisionId: Option.some(RecipeRevisionId.make(uuid(`b${recipe}`))),
  servings: Servings.make(2),
  eatenBy: { _tag: "Everyone" },
  state: "Uncooked",
  eaten: false
})

export const monday = meal("0001", "2027-01-04", "002")
export const wednesday = meal("0003", "2027-01-06", "001")
export const friday = meal("0005", "2027-01-08", "001")
const plan = new Map([monday, wednesday, friday].map((entry) => [entry.slotId, entry]))

/** Soup for two meals and cutlets for one, in four steps; the last waits for the soup. */
const input = Schema.decodeUnknownSync(MealPrepInput)({
  title: "Soup and cutlets",
  overview: "Three dinners for two.",
  equipment: [{ name: "Large pot", count: 1 }],
  storingMinutes: 15,
  dishes: [
    {
      name: "Lentil soup",
      foods: [
        {
          name: "Lentil soup",
          unit: "g",
          meals: [
            { slotId: wednesday.slotId, quantity: 800 },
            { slotId: friday.slotId, quantity: 800 }
          ],
          keeps: [
            { place: "fridge", days: 3 },
            { place: "freezer", days: 90 }
          ]
        }
      ]
    },
    {
      name: "Cutlets",
      foods: [
        {
          name: "Breaded cutlets, raw",
          unit: "piece",
          meals: [{ slotId: monday.slotId, quantity: 4 }],
          keeps: [
            { place: "fridge", days: 2 },
            { place: "freezer", days: 60 }
          ]
        }
      ],
      finishing: [{ text: "Fry.", timerSeconds: 240 }],
      minutesOnTheDay: 12,
      doneAhead: "Breaded.",
      differs: "Breaded a day ahead."
    }
  ],
  steps: [
    {
      section: "Soup",
      title: "Chop the onions",
      actions: [{ text: "Chop them finely.", timerSeconds: 60 }],
      minutes: 10,
      dishes: [0],
      uses: [{ food: "Onion", dishes: [{ dish: 0, amount: { quantity: 1, unit: "piece" } }] }]
    },
    {
      title: "Start the soup",
      actions: [{ text: "Simmer it." }],
      minutes: 5,
      dishes: [0],
      timer: { name: "Soup", seconds: 2400, where: "Large pot", atEnd: "Take the soup off the heat" }
    },
    {
      section: "Cutlets",
      title: "Bread the cutlets",
      actions: [{ text: "Flour, egg, crumbs." }],
      minutes: 15,
      dishes: [1]
    },
    { title: "Blend the soup", actions: [{ text: "Blend it smooth." }], minutes: 5, dishes: [0], waitsFor: [1] }
  ]
})

const written = Result.getOrThrow(
  writeMealPrep(input, {
    cookOn: sunday,
    meals: plan,
    recipes: new Map(
      [monday, wednesday].flatMap(({ recipeId, revisionId }) =>
        Option.isSome(recipeId) && Option.isSome(revisionId)
          ? [[recipeId.value, { revisionId: revisionId.value, ingredients: 2 }] as const]
          : []
      )
    ),
    elsewhere: new Map()
  })
)

export const mealPrep = (rest: Partial<MealPrep> = {}): MealPrep => ({
  id: prepId,
  householdId: HouseholdId.make(ids.household),
  cookOn: sunday,
  revisionId: MealPrepRevisionId.make(uuid("ae01")),
  ...written,
  origin: "chef",
  progress: noProgress,
  archivedAt: Option.none(),
  version: Schema.decodeUnknownSync(MealPrep.fields.version)(0),
  ...rest
})

export const prepView = (rest: Partial<MealPrep> = {}, today: IsoDate = sunday): MealPrepView =>
  viewMealPrep(mealPrep(rest), plan, today)

export const prepSummary = (rest: Partial<MealPrep> = {}): MealPrepSummary => summarizeMealPrep(mealPrep(rest), plan)

/** The timer of `step`, ending at `endsAt`. */
export const clock = (step: number, seconds: number, endsAt: number): PrepProgress["timers"][number] => ({
  step,
  seconds,
  state: { _tag: "Running", endsAt: DateTime.makeUnsafe(endsAt) }
})
