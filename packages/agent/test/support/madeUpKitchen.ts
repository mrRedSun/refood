import {
  AggregateVersion,
  MealSlot,
  MealSlotId,
  MondayDate,
  PositiveQuantity,
  RecipeContent,
  RecipeId,
  RecipeRevisionId,
  Servings,
  SilpoProductId,
  WeeklyPlanId
} from "@refood/domain"
import { memoryPantry, type Repositories } from "@refood/mcp-server"
import { DateTime, Effect, Option } from "effect"
import { householdId, owner } from "../fakes.ts"
import { unusedRepositories } from "./unusedRepositories.ts"

// An invented week behind the Silpo tools: a plan of 45 foods at 800 g each, a Pantry that covers 15
// of them and part of 3 more, and a cart holding two 400 g packs of each. The cart's products are
// ones this server never searched, as after a restart: only the chat's cards name them.

export const weekStart = MondayDate.make("2027-01-04")

export const foods: readonly string[] = [
  "куряче філе",
  "яловичий фарш",
  "свинина",
  "лосось",
  "яйця",
  "молоко",
  "кефір",
  "сметана",
  "вершкове масло",
  "твердий сир",
  "кисломолочний сир",
  "грецький йогурт",
  "гречка",
  "рис",
  "макарони",
  "вівсяні пластівці",
  "борошно",
  "хліб",
  "картопля",
  "цибуля",
  "морква",
  "буряк",
  "капуста",
  "помідори",
  "огірки",
  "солодкий перець",
  "кабачок",
  "печериці",
  "часник",
  "лимон",
  "яблука",
  "банани",
  "оливкова олія",
  "томатна паста",
  "консервована квасоля",
  "цукор",
  "булгур",
  "сочевиця",
  "горох",
  "вершки",
  "моцарела",
  "броколі",
  "шпинат",
  "авокадо",
  "апельсини"
]

/** The foods the Pantry has more than enough of. */
const covered = foods.filter((_, index) => index % 3 === 0)
/** Foods the Pantry has 500 g of, so one pack of the two still has to be bought. */
const partly = [foods[1], foods[16], foods[31]].filter((food) => food !== undefined)

const grams = (quantity: number) => ({ quantity: PositiveQuantity.make(quantity), unit: "g" as const })

export const cartId = (index: number) =>
  SilpoProductId.make(`00000000-0000-4000-b000-${String(index + 1).padStart(12, "0")}`)

const title = (food: string) => `${food.charAt(0).toUpperCase()}${food.slice(1)} «Ферма» 400г`

/** What the cart is to hold once the Pantry is taken off, for the products that change. */
export const expectedLowering: ReadonlyMap<SilpoProductId, number> = new Map(
  foods.flatMap((food, index): (readonly [SilpoProductId, number])[] => {
    if (covered.includes(food)) return [[cartId(index), 0] as const]
    return partly.includes(food) ? [[cartId(index), 1] as const] : []
  })
)

const content = RecipeContent.make({
  title: "Тиждень",
  locale: "uk",
  servings: Servings.make(4),
  ingredients: foods.map((name) => ({
    name,
    amount: Option.some(grams(800)),
    confidence: Option.none(),
    grams: Option.none(),
    nutrition: Option.none()
  })),
  steps: []
})

const recipeId = RecipeId.make("00000000-0000-4000-9000-000000000001")

const plan = {
  id: WeeklyPlanId.make("00000000-0000-4000-9000-000000000002"),
  householdId,
  weekStart,
  version: AggregateVersion.make(0)
}

const slot = MealSlot.make({
  id: MealSlotId.make("00000000-0000-4000-9000-000000000003"),
  weeklyPlanId: plan.id,
  day: 0,
  meal: "dinner",
  recipeId: Option.some(recipeId),
  servings: Servings.make(4),
  version: AggregateVersion.make(0)
})

/** The Household: its plan, Pantry and the products its chats have shown. */
export const madeUpKitchen = (): Repositories => {
  const atHome = [
    ...covered.map((name) => ({ name, quantity: 1000 })),
    ...partly.map((name) => ({ name, quantity: 500 }))
  ]
  const pantry = memoryPantry(
    householdId,
    atHome.map(({ name, quantity }) => ({
      name,
      place: "pantry" as const,
      stock: { _tag: "Measured" as const, amount: grams(quantity) }
    }))
  ).repository
  const base = unusedRepositories(pantry)
  return {
    ...base,
    plans: {
      ...base.plans,
      forWeek: (week) => Effect.succeed(week === weekStart ? Option.some({ plan, slots: [slot] }) : Option.none())
    },
    recipes: {
      ...base.recipes,
      get: () =>
        Effect.succeed({
          id: recipeId,
          revisionId: RecipeRevisionId.make("00000000-0000-4000-9000-000000000004"),
          revisionNumber: 1,
          version: AggregateVersion.make(0),
          content,
          image: Option.none(),
          authorId: owner.memberId,
          revisedAt: DateTime.makeUnsafe("2027-01-01T00:00:00Z"),
          origin: "member"
        })
    },
    products: {
      proposedPhoto: () => Effect.succeedNone,
      shownTo: (_member, ids) =>
        Effect.succeed(
          foods.flatMap((food, index) =>
            ids.includes(cartId(index))
              ? [
                  {
                    productId: cartId(index),
                    title: title(food),
                    price: 50,
                    unit: "400г",
                    displayRatio: "400г",
                    weighted: false,
                    step: 1,
                    inStock: true
                  }
                ]
              : []
          )
        )
    }
  }
}

/** The cart as the chef filled it for the plan, before anything at home was thought of. */
export const filledCart: ReadonlyMap<SilpoProductId, number> = new Map(foods.map((_, index) => [cartId(index), 2]))
