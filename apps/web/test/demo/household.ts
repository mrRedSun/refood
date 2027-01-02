import {
  ChatHistoryMessage,
  ChatThread,
  ItemMatch,
  type Locale,
  RecipeContent,
  type Meal,
  PantryItem,
  ShoppingList,
  WeekView
} from "@refood/domain"
import { Schema } from "effect"
import type { Week } from "../../src/api/planApi.ts"
import type { RecipeRecord } from "../../src/features/recipes/api/RecipeApi.ts"
import { ids } from "../fixtures.ts"
import { pantryItem } from "../pantryFixtures.ts"
import { demoImage, demoKitchen, demoRecipeId, perServing, type RecipeKey } from "./recipes.ts"

// The demo Household's week, shopping, Pantry and chat: Marta and Taras of test/fixtures.ts, invented.

const uuid = (n: number, tail: string) => `${String(n).padStart(8, "0")}-d3e0-4a11-8b22-${tail}`

export const demoIds = {
  plan: uuid(1, "000000000010"),
  list: uuid(1, "000000000020"),
  thread: uuid(1, "000000000030"),
  olderThread: uuid(2, "000000000030")
} as const

/** `days` after `week`'s Monday, as a date. */
const dayOf = (week: Week, days: number): string => {
  const date = new Date(`${week}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

const at = (week: Week, days: number, time: string): string => `${dayOf(week, days)}T${time}:00.000Z`

/** Each planned meal of the week: day from Monday, meal, dish and how many it is for. */
const planned: readonly (readonly [day: number, meal: Meal, recipe: RecipeKey, servings: number])[] = [
  [0, "breakfast", "porridge", 2],
  [0, "dinner", "buckwheat", 4],
  [1, "lunch", "soup", 2],
  [1, "dinner", "salmon", 2],
  [2, "breakfast", "syrnyky", 2],
  [2, "lunch", "soup", 2],
  [2, "dinner", "curry", 4],
  [3, "lunch", "curry", 2],
  [3, "dinner", "salad", 2],
  [4, "breakfast", "porridge", 2],
  [4, "dinner", "buckwheat", 4],
  [5, "breakfast", "syrnyky", 2],
  [5, "lunch", "soup", 2],
  [5, "dinner", "salmon", 2],
  [6, "lunch", "curry", 2],
  [6, "dinner", "salad", 2]
]

/** The day of the week the pictures are taken on: Wednesday, so two days are behind. */
export const demoToday = 2

type Totals = ReturnType<typeof perServing>
const add = (left: Totals, right: Totals): Totals => ({
  kcal: left.kcal + right.kcal,
  proteinG: left.proteinG + right.proteinG,
  fatG: left.fatG + right.fatG,
  carbsG: left.carbsG + right.carbsG
})
const none: Totals = { kcal: 0, proteinG: 0, fatG: 0, carbsG: 0 }
const complete = (totals: Totals) => ({ _tag: "Complete", approximate: false, totals })

export const demoWeek = (week: Week, recipes: readonly RecipeRecord[]): WeekView => {
  const byKey = (key: RecipeKey) => {
    const recipe = recipes.find((record) => record.id === demoRecipeId(key))
    if (recipe === undefined) throw new Error(`The demo kitchen has no ${key}.`)
    return recipe
  }
  const slots = planned.map(([day, meal, key, servings], n) => ({
    slot: {
      id: uuid(n + 1, "000000000011"),
      weeklyPlanId: demoIds.plan,
      day,
      meal,
      recipeId: demoRecipeId(key),
      servings,
      eaten: day < demoToday,
      version: 1
    },
    macros: complete(perServing(byKey(key)))
  }))
  const days = Array.from({ length: 7 }, (_, day) =>
    planned.filter(([slotDay]) => slotDay === day).reduce((sum, [, , key]) => add(sum, perServing(byKey(key))), none)
  )
  const week7 = days.reduce(add, none)
  const average: Totals = {
    kcal: Math.round(week7.kcal / 7),
    proteinG: Math.round(week7.proteinG / 7),
    fatG: Math.round(week7.fatG / 7),
    carbsG: Math.round(week7.carbsG / 7)
  }
  return Schema.decodeUnknownSync(WeekView)({
    weekStart: week,
    planId: demoIds.plan,
    slots,
    days: days.map(complete),
    week: complete(average),
    people: [],
    batches: [
      {
        recipeId: demoRecipeId("soup"),
        slotIds: slots.filter((_, n) => planned[n]?.[2] === "soup").map(({ slot }) => slot.id),
        servings: 6
      }
    ],
    targets: { household: [{ _tag: "DailyEnergy", kcal: 2100 }], members: [] }
  })
}

const listLines: readonly (readonly [en: string, uk: string, quantity: number, unit: string, checked: boolean])[] = [
  ["buckwheat", "гречка", 600, "g", false],
  ["mushrooms", "печериці", 800, "g", false],
  ["chicken thighs", "курячі стегна", 800, "g", false],
  ["salmon fillet", "філе лосося", 700, "g", false],
  ["baby potatoes", "молода картопля", 1000, "g", true],
  ["red lentils", "червона сочевиця", 250, "g", false],
  ["coconut milk", "кокосове молоко", 400, "ml", false],
  ["curd cheese", "кисломолочний сир", 800, "g", false],
  ["feta", "фета", 300, "g", true],
  ["tomatoes", "помідори", 6, "piece", false],
  ["cucumber", "огірок", 2, "piece", false],
  ["lemon", "лимон", 2, "piece", false]
]

const listItemId = (n: number) => uuid(n + 1, "000000000021")

export const demoList = (locale: Locale): ShoppingList =>
  Schema.decodeUnknownSync(ShoppingList)({
    id: demoIds.list,
    householdId: ids.household,
    weeklyPlanId: demoIds.plan,
    version: 1,
    items: listLines.map(([en, uk, quantity, unit, checked], n) => ({
      id: listItemId(n),
      name: locale === "uk" ? uk : en,
      amount: { quantity, unit },
      checked,
      source: "plan"
    }))
  })

/** Silpo's answer for each line: invented products and prices, in hryvnias. */
const products: readonly (readonly [title: string, price: number, unit: string, quantity: number])[] = [
  ["Гречка ядриця, 800 г", 62.9, "шт", 1],
  ["Печериці, 500 г", 64.5, "шт", 2],
  ["Стегно куряче охолоджене", 189.0, "кг", 0.8],
  ["Філе лосося охолоджене", 1299.0, "кг", 0.7],
  ["Картопля молода", 54.9, "кг", 1],
  ["Сочевиця червона, 400 г", 71.9, "шт", 1],
  ["Молоко кокосове, 400 мл", 84.9, "шт", 1],
  ["Сир кисломолочний 9%, 350 г", 79.9, "шт", 2],
  ["Сир фета, 200 г", 98.5, "шт", 2],
  ["Помідори черрі", 159.0, "кг", 0.6],
  ["Огірки короткоплідні", 129.0, "кг", 0.4],
  ["Лимон", 89.9, "кг", 0.3]
]

export const demoMatches = (): readonly ItemMatch[] =>
  products.map(([title, price, unit, quantity], n) =>
    Schema.decodeUnknownSync(ItemMatch)({
      itemId: listItemId(n),
      candidates: [
        {
          productId: String(900_100 + n),
          title,
          price,
          unit,
          inStock: true,
          weighted: unit === "кг"
        }
      ],
      suggestion: { productId: String(900_100 + n), quantity, substituted: false }
    })
  )

export const demoPantry = (week: Week, locale: Locale) => {
  const name = (en: string, uk: string) => (locale === "uk" ? uk : en)
  const soup = Schema.decodeUnknownSync(PantryItem)({
    id: uuid(1, "000000000040"),
    householdId: ids.household,
    name: name("Chicken soup", "Курячий суп"),
    place: "freezer",
    stock: { _tag: "Measured", amount: { quantity: 1500, unit: "g" } },
    homeMade: {
      description: name("Three portions, without noodles.", "Три порції, без локшини."),
      madeOn: dayOf(week, -5),
      bestBefore: dayOf(week, 85),
      howToUse: name(
        "Thaw overnight, warm and add fresh noodles.",
        "Розморозьте за ніч, розігрійте й додайте локшину."
      ),
      recipeId: demoRecipeId("soup"),
      origin: "chef"
    },
    version: 1
  })
  return [
    soup,
    pantryItem(2, name("milk", "молоко"), "fridge", { quantity: 900, unit: "ml" }),
    pantryItem(3, name("eggs", "яйця"), "fridge", { quantity: 6, unit: "piece" }),
    pantryItem(4, name("butter", "вершкове масло"), "fridge", { quantity: 150, unit: "g" }),
    pantryItem(5, name("sour cream", "сметана"), "fridge", { quantity: 300, unit: "g" }),
    pantryItem(6, name("carrots", "морква"), "fridge", { quantity: 5, unit: "piece" }),
    pantryItem(7, name("frozen berries", "заморожені ягоди"), "freezer", { quantity: 450, unit: "g" }),
    pantryItem(8, name("rolled oats", "вівсяні пластівці"), "pantry", { quantity: 700, unit: "g" }),
    pantryItem(9, name("egg noodles", "яєчна локшина"), "pantry", { quantity: 250, unit: "g" }),
    pantryItem(10, name("olive oil", "оливкова олія"), "pantry", "onHand"),
    pantryItem(11, name("flour", "борошно"), "pantry", "low"),
    pantryItem(12, name("honey", "мед"), "pantry", "onHand"),
    pantryItem(13, name("salt", "сіль"), "spices", "onHand"),
    pantryItem(14, name("oregano", "орегано"), "spices", "onHand"),
    pantryItem(15, name("curry paste", "паста каррі"), "spices", "low")
  ]
}

export const demoThreads = (week: Week, locale: Locale): readonly ChatThread[] =>
  [
    {
      id: demoIds.thread,
      title: locale === "uk" ? "Вечері на тиждень" : "Dinners for the week",
      createdAt: at(week, -1, "18:10")
    },
    {
      id: demoIds.olderThread,
      title: locale === "uk" ? "Що приготувати з гречки" : "What to make with buckwheat",
      createdAt: at(week, -6, "12:30")
    }
  ].map((thread) =>
    Schema.decodeUnknownSync(ChatThread)({
      ...thread,
      memberId: ids.marta,
      householdId: ids.household,
      sharedWithHousehold: true
    })
  )

const encodeContent = Schema.encodeSync(RecipeContent)

const cardId = (n: number) => uuid(n, "000000000031")

export const demoMessages = (week: Week, locale: Locale): readonly ChatHistoryMessage[] => {
  const uk = locale === "uk"
  const recipes = demoKitchen(locale)
  const curry = recipes.find((recipe) => recipe.id === demoRecipeId("curry"))
  const title = (key: RecipeKey) => recipes.find((recipe) => recipe.id === demoRecipeId(key))?.content.title ?? key
  const weekSlots = planned
    .filter(([, meal]) => meal === "dinner")
    .map(([day, meal, key, servings]) => ({
      day,
      meal,
      servings,
      recipe: { recipeId: demoRecipeId(key), title: title(key) }
    }))
  const message = (author: "member" | "agent", text: string, time: string, cards: readonly unknown[] = []) =>
    Schema.decodeUnknownSync(ChatHistoryMessage)({
      author,
      text,
      at: at(week, -1, time),
      holdsImported: false,
      photos: [],
      cards: cards.map((card, n) => ({ id: cardId(Number(time.replace(":", "")) + n), card }))
    })
  return [
    message(
      "member",
      uk
        ? "Сплануй вечері на цей тиждень. У вівторок щось швидке, і хочеться більше овочів."
        : "Plan our dinners for this week. Something quick on Tuesday, and more vegetables please.",
      "18:10"
    ),
    message(
      "agent",
      uk
        ? "Готово. Вівторок займе пів години, а суп можна зварити один раз на три обіди. Список покупок уже оновлено."
        : "Done. Tuesday takes half an hour, and one pot of soup covers three lunches. The shopping list is updated.",
      "18:11",
      [{ _tag: "WeeklyPlan", weekStart: week, slots: weekSlots }]
    ),
    message(
      "member",
      uk ? "А можна щось із сочевицею замість курки в середу?" : "Could Wednesday be something with lentils instead?",
      "18:14"
    ),
    message(
      "agent",
      uk
        ? "Ось каррі з червоної сочевиці: 35 хвилин, одна каструля, і вистачить на обід у четвер."
        : "Here is a red lentil curry: 35 minutes, one pot, and enough left for Thursday's lunch.",
      "18:15",
      curry === undefined
        ? []
        : [{ _tag: "Suggestion", content: encodeContent(curry.content), photo: demoImage("curry"), savedAs: curry.id }]
    )
  ]
}
