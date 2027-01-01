import {
  AggregateVersion,
  ChatThread,
  RecipeContent,
  RecipeId,
  RecipeRevisionId,
  ShoppingList,
  WeekView
} from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import type { Week } from "../src/api/planApi.ts"
import type { RecipeRecord } from "../src/features/recipes/api/RecipeApi.ts"
import { ids } from "./fixtures.ts"
import { fakeKitchen } from "./kitchen.ts"

export const planIds = {
  thread: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  recipe: "3c5e7a9b-1d2f-4b6c-8d0e-2f4a6b8c0d1e",
  revision: "9c1e3a5b-7d9f-4b2c-8e4a-6f8b0d2e4a6c",
  slot: "4d6f8b0c-2e3a-4c7d-9e1f-3a5b7c9d1e2f",
  plan: "5e7a9c1d-3f4b-4d8e-8f2a-4b6c8d0e2f3a",
  list: "6f8b0d2e-4a5c-4e9f-9a3b-5c7d9e1f3a4b",
  milk: "7a9c1e3f-5b6d-4f0a-8b4c-6d8e0f2a4b5c",
  checkpoint: "8b0d2f4a-6c7e-4a1b-9c5d-7e9f1a3b5c6d"
} as const

export const thread = Schema.decodeUnknownSync(ChatThread)({
  id: planIds.thread,
  memberId: ids.marta,
  householdId: ids.household,
  title: "Dinner ideas",
  sharedWithHousehold: false,
  createdAt: "2027-01-04T09:00:00.000Z"
})

export const recipes: readonly RecipeRecord[] = [
  {
    id: RecipeId.make(planIds.recipe),
    revisionId: RecipeRevisionId.make(planIds.revision),
    version: AggregateVersion.make(1),
    content: Schema.decodeUnknownSync(RecipeContent)({
      title: "Borshch",
      locale: "en",
      servings: 4,
      ingredients: [],
      steps: []
    }),
    photo: Option.none()
  }
]

/** Fake `RecipeApi` + `ChefApi` serving `planFixtures`'s `recipes`. */
export const planKitchen = () => fakeKitchen({ recipes: { list: () => Effect.succeed(recipes) } })

const zero = { _tag: "Complete", approximate: false, totals: { kcal: 0, proteinG: 0, fatG: 0, carbsG: 0 } }
const soup = { _tag: "Complete", approximate: false, totals: { kcal: 640, proteinG: 30, fatG: 20, carbsG: 70 } }

export const mondaySlot = {
  id: planIds.slot,
  weeklyPlanId: planIds.plan,
  day: 0,
  meal: "dinner",
  recipeId: planIds.recipe,
  servings: 4,
  version: 1
} as const

export const weekView = (
  weekStart: Week,
  options: {
    readonly planned?: boolean
    readonly servings?: number
    readonly recipeId?: string | null
    readonly people?: readonly { readonly memberId: string; readonly displayName: string }[]
  } = {}
): WeekView => {
  const slot = {
    ...mondaySlot,
    servings: options.servings ?? mondaySlot.servings,
    recipeId: options.recipeId === undefined ? mondaySlot.recipeId : options.recipeId
  }
  return Schema.decodeUnknownSync(WeekView)({
    weekStart,
    planId: options.planned === true ? planIds.plan : null,
    slots: options.planned === true ? [{ slot, macros: soup }] : [],
    days: [options.planned === true ? soup : zero, zero, zero, zero, zero, zero, zero],
    week: options.planned === true ? soup : zero,
    people: (options.people ?? []).map((person) => ({
      ...person,
      days: [options.planned === true ? soup : zero, zero, zero, zero, zero, zero, zero],
      week: options.planned === true ? soup : zero
    })),
    batches: [],
    targets: { household: [{ _tag: "DailyEnergy", kcal: 2100 }], members: [] }
  })
}

export const shoppingList = (checked = false, version = 1): ShoppingList =>
  Schema.decodeUnknownSync(ShoppingList)({
    id: planIds.list,
    householdId: ids.household,
    weeklyPlanId: planIds.plan,
    version,
    items: [{ id: planIds.milk, name: "Milk", amount: { quantity: 500, unit: "ml" }, checked, source: "plan" }]
  })
