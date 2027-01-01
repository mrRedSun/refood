import {
  CookingPot,
  EggFried,
  Fish,
  Flame,
  Leaf,
  Salad,
  Soup,
  Wheat,
  type Change,
  type IconGlyph
} from "../src/index.ts"
import type { Locale, Localized } from "./i18n.ts"

/** Invented sample content for the prototype. No real people or accounts. */

export type Unit = "g" | "ml" | "pcs" | "tbsp" | "tsp" | "pinch"

const unitNames: Readonly<Record<Unit, Localized>> = {
  g: { uk: "г", en: "g" },
  ml: { uk: "мл", en: "ml" },
  pcs: { uk: "шт.", en: "" },
  tbsp: { uk: "ст. л.", en: "tbsp" },
  tsp: { uk: "ч. л.", en: "tsp" },
  pinch: { uk: "дрібка", en: "pinch" }
}

export interface Ingredient {
  readonly name: Localized
  readonly amount?: { readonly value: number; readonly unit: Unit }
  /** Shown when there is no amount, e.g. "for frying". */
  readonly note?: Localized
}

export interface Step {
  readonly text: Localized
  readonly timerMinutes?: number
}

export type RecipeTag = "quick" | "vegetarian" | "batch"

export interface SampleRecipe {
  readonly id: string
  readonly title: Localized
  readonly icon: IconGlyph
  readonly minutes: number
  readonly servings: number
  readonly tags: readonly RecipeTag[]
  readonly ingredients: readonly Ingredient[]
  readonly steps: readonly Step[]
}

export const formatAmount = (locale: Locale, ingredient: Ingredient, scale: number): string => {
  if (ingredient.amount === undefined) return ingredient.note?.[locale] ?? ""
  const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(ingredient.amount.value * scale)
  const unit = unitNames[ingredient.amount.unit][locale]
  return unit.length > 0 ? `${value} ${unit}` : value
}

export const recipes: readonly SampleRecipe[] = [
  {
    id: "syrnyky",
    title: { uk: "Сирники", en: "Syrnyky" },
    icon: EggFried,
    minutes: 25,
    servings: 4,
    tags: ["quick", "vegetarian"],
    ingredients: [
      { name: { uk: "Кисломолочний сир", en: "Curd cheese" }, amount: { value: 500, unit: "g" } },
      { name: { uk: "Яйце", en: "Egg" }, amount: { value: 1, unit: "pcs" } },
      { name: { uk: "Борошно", en: "Flour" }, amount: { value: 4, unit: "tbsp" } },
      { name: { uk: "Цукор", en: "Sugar" }, amount: { value: 2, unit: "tbsp" } },
      { name: { uk: "Сіль", en: "Salt" }, amount: { value: 1, unit: "pinch" } },
      { name: { uk: "Олія", en: "Vegetable oil" }, note: { uk: "для смаження", en: "for frying" } }
    ],
    steps: [
      {
        text: {
          uk: "Розім'яти кисломолочний сир виделкою до однорідності.",
          en: "Mash the curd cheese with a fork until smooth."
        }
      },
      {
        text: {
          uk: "Додати яйце, цукор, дрібку солі та 2 ст. л. борошна, перемішати.",
          en: "Add the egg, sugar, a pinch of salt and 2 tbsp of flour, and mix."
        }
      },
      {
        text: {
          uk: "Сформувати невеликі сирники й обкачати їх у решті борошна.",
          en: "Shape small patties and dust them in the rest of the flour."
        }
      },
      {
        text: {
          uk: "Обсмажити на олії на середньому вогні по 3 хвилини з кожного боку.",
          en: "Fry in oil over medium heat for 3 minutes on each side."
        },
        timerMinutes: 3
      },
      { text: { uk: "Подати зі сметаною або ягідним варенням.", en: "Serve with sour cream or berry jam." } }
    ]
  },
  {
    id: "borshch",
    title: { uk: "Борщ з яловичиною", en: "Borshch with beef" },
    icon: Soup,
    minutes: 120,
    servings: 6,
    tags: ["batch"],
    ingredients: [
      { name: { uk: "Яловичина на кістці", en: "Beef on the bone" }, amount: { value: 600, unit: "g" } },
      { name: { uk: "Буряк", en: "Beetroot" }, amount: { value: 2, unit: "pcs" } },
      { name: { uk: "Картопля", en: "Potatoes" }, amount: { value: 4, unit: "pcs" } },
      { name: { uk: "Капуста", en: "Cabbage" }, amount: { value: 300, unit: "g" } },
      { name: { uk: "Морква", en: "Carrot" }, amount: { value: 1, unit: "pcs" } },
      { name: { uk: "Цибуля", en: "Onion" }, amount: { value: 1, unit: "pcs" } },
      { name: { uk: "Томатна паста", en: "Tomato paste" }, amount: { value: 2, unit: "tbsp" } },
      { name: { uk: "Кріп і часник", en: "Dill and garlic" }, note: { uk: "за смаком", en: "to taste" } }
    ],
    steps: [
      {
        text: {
          uk: "Залити яловичину 3 л холодної води й варити на малому вогні протягом 1,5 години.",
          en: "Cover the beef with 3 l of cold water and simmer over low heat for 1½ hours."
        },
        timerMinutes: 90
      },
      {
        text: {
          uk: "Натерти буряк і моркву, дрібно нарізати цибулю.",
          en: "Grate the beetroot and carrot, and finely chop the onion."
        }
      },
      {
        text: {
          uk: "Обсмажити овочі на олії протягом 10 хвилин, наприкінці додати томатну пасту.",
          en: "Fry the vegetables in oil for 10 minutes, adding the tomato paste at the end."
        },
        timerMinutes: 10
      },
      {
        text: {
          uk: "Покласти в бульйон картоплю й капусту, варити протягом 15 хвилин.",
          en: "Add the potatoes and cabbage to the broth and cook for 15 minutes."
        },
        timerMinutes: 15
      },
      {
        text: {
          uk: "Додати засмажку, часник і кріп, вимкнути вогонь і дати настоятися 20 хвилин.",
          en: "Stir in the fried vegetables, garlic and dill, turn off the heat and let it rest for 20 minutes."
        },
        timerMinutes: 20
      }
    ]
  },
  {
    id: "varenyky",
    title: { uk: "Вареники з картоплею", en: "Varenyky with potato" },
    icon: CookingPot,
    minutes: 70,
    servings: 4,
    tags: ["vegetarian", "batch"],
    ingredients: [
      { name: { uk: "Борошно", en: "Flour" }, amount: { value: 400, unit: "g" } },
      { name: { uk: "Вода", en: "Water" }, amount: { value: 200, unit: "ml" } },
      { name: { uk: "Картопля", en: "Potatoes" }, amount: { value: 6, unit: "pcs" } },
      { name: { uk: "Цибуля", en: "Onion" }, amount: { value: 2, unit: "pcs" } },
      { name: { uk: "Вершкове масло", en: "Butter" }, amount: { value: 30, unit: "g" } }
    ],
    steps: [
      {
        text: {
          uk: "Замісити тісто й залишити його під рушником на 30 хвилин.",
          en: "Knead the dough and rest it under a towel for 30 minutes."
        },
        timerMinutes: 30
      },
      {
        text: {
          uk: "Зварити картоплю й розім'яти з обсмаженою цибулею.",
          en: "Boil the potatoes and mash them with fried onion."
        }
      },
      {
        text: {
          uk: "Розкачати тісто, вирізати кружальця й наліпити вареники.",
          en: "Roll out the dough, cut circles and fill and seal the varenyky."
        }
      },
      {
        text: {
          uk: "Варити в підсоленій воді 4 хвилини після спливання.",
          en: "Boil in salted water for 4 minutes after they float."
        },
        timerMinutes: 4
      }
    ]
  },
  {
    id: "deruny",
    title: { uk: "Деруни зі сметаною", en: "Deruny with sour cream" },
    icon: Flame,
    minutes: 30,
    servings: 3,
    tags: ["quick", "vegetarian"],
    ingredients: [
      { name: { uk: "Картопля", en: "Potatoes" }, amount: { value: 6, unit: "pcs" } },
      { name: { uk: "Цибуля", en: "Onion" }, amount: { value: 1, unit: "pcs" } },
      { name: { uk: "Яйце", en: "Egg" }, amount: { value: 1, unit: "pcs" } },
      { name: { uk: "Сметана", en: "Sour cream" }, amount: { value: 150, unit: "g" } }
    ],
    steps: [
      {
        text: {
          uk: "Натерти картоплю й цибулю на дрібній тертці, відтиснути сік.",
          en: "Finely grate the potatoes and onion, and squeeze out the liquid."
        }
      },
      { text: { uk: "Додати яйце, сіль і перемішати.", en: "Add the egg and salt, and mix." } },
      {
        text: { uk: "Смажити на олії по 4 хвилини з кожного боку.", en: "Fry in oil for 4 minutes on each side." },
        timerMinutes: 4
      }
    ]
  },
  {
    id: "holubtsi",
    title: { uk: "Голубці", en: "Holubtsi" },
    icon: Leaf,
    minutes: 95,
    servings: 6,
    tags: ["batch"],
    ingredients: [
      { name: { uk: "Капуста", en: "Cabbage" }, amount: { value: 1, unit: "pcs" } },
      { name: { uk: "Свиний фарш", en: "Minced pork" }, amount: { value: 500, unit: "g" } },
      { name: { uk: "Рис", en: "Rice" }, amount: { value: 150, unit: "g" } }
    ],
    steps: [
      {
        text: { uk: "Бланшувати капустяне листя протягом 3 хвилин.", en: "Blanch the cabbage leaves for 3 minutes." },
        timerMinutes: 3
      },
      {
        text: {
          uk: "Загорнути начинку в листя й тушкувати 1 годину.",
          en: "Wrap the filling in the leaves and braise for 1 hour."
        },
        timerMinutes: 60
      }
    ]
  },
  {
    id: "beet-salad",
    title: { uk: "Салат із буряком і бринзою", en: "Beetroot and feta salad" },
    icon: Salad,
    minutes: 15,
    servings: 2,
    tags: ["quick", "vegetarian"],
    ingredients: [
      { name: { uk: "Печений буряк", en: "Roasted beetroot" }, amount: { value: 2, unit: "pcs" } },
      { name: { uk: "Бринза", en: "Feta" }, amount: { value: 100, unit: "g" } }
    ],
    steps: [
      {
        text: {
          uk: "Нарізати буряк, покришити бринзу, полити олією.",
          en: "Slice the beetroot, crumble the feta and dress with oil."
        }
      }
    ]
  },
  {
    id: "mackerel",
    title: { uk: "Запечена скумбрія", en: "Baked mackerel" },
    icon: Fish,
    minutes: 35,
    servings: 2,
    tags: [],
    ingredients: [{ name: { uk: "Скумбрія", en: "Mackerel" }, amount: { value: 2, unit: "pcs" } }],
    steps: [
      { text: { uk: "Запікати за 200 °C протягом 25 хвилин.", en: "Bake at 200 °C for 25 minutes." }, timerMinutes: 25 }
    ]
  },
  {
    id: "buckwheat",
    title: { uk: "Гречка з грибами", en: "Buckwheat with mushrooms" },
    icon: Wheat,
    minutes: 25,
    servings: 3,
    tags: ["quick", "vegetarian", "batch"],
    ingredients: [
      { name: { uk: "Гречка", en: "Buckwheat" }, amount: { value: 250, unit: "g" } },
      { name: { uk: "Печериці", en: "Mushrooms" }, amount: { value: 300, unit: "g" } }
    ],
    steps: [
      {
        text: {
          uk: "Обсмажити гриби, додати гречку й воду, варити 18 хвилин.",
          en: "Fry the mushrooms, add buckwheat and water, and cook for 18 minutes."
        },
        timerMinutes: 18
      }
    ]
  }
]

export const recipeById = (id: string): SampleRecipe | undefined => recipes.find((recipe) => recipe.id === id)

export interface Member {
  readonly name: Localized
  readonly role: Localized
}

/** The Member the prototype is signed in as. */
export const currentMember: Member = {
  name: { uk: "Оксана Коваленко", en: "Oksana Kovalenko" },
  role: { uk: "Ви", en: "You" }
}

export const household = {
  name: { uk: "Коваленки", en: "The Kovalenkos" },
  members: [
    currentMember,
    { name: { uk: "Тарас Коваленко", en: "Taras Kovalenko" }, role: { uk: "Учасник", en: "Member" } },
    { name: { uk: "Марічка Коваленко", en: "Marichka Kovalenko" }, role: { uk: "Учасниця", en: "Member" } }
  ] satisfies readonly Member[],
  kitchenNotes: [
    { uk: "Тарас не їсть кінзу", en: "Taras doesn't eat coriander" },
    { uk: "Духовка гріє на 10 °C сильніше, ніж показує", en: "The oven runs 10 °C hotter than it says" },
    { uk: "На будні — страви до 40 хвилин", en: "Weeknight dishes take 40 minutes at most" }
  ] satisfies readonly Localized[]
} as const

export type MealKind = "breakfast" | "lunch" | "dinner"

export interface MealSlot {
  readonly meal: MealKind
  readonly recipeId?: string
  readonly servings?: number
}

/** The week of Monday 28 December 2026, keyed by ISO date. */
export const weekStart = new Date(Date.UTC(2026, 11, 28))

export const plan: Readonly<Record<number, readonly MealSlot[]>> = {
  0: [
    { meal: "breakfast", recipeId: "syrnyky", servings: 3 },
    { meal: "lunch", recipeId: "borshch", servings: 3 },
    { meal: "dinner", recipeId: "mackerel", servings: 2 }
  ],
  1: [
    { meal: "breakfast", recipeId: "syrnyky", servings: 3 },
    { meal: "lunch", recipeId: "borshch", servings: 3 },
    { meal: "dinner", recipeId: "deruny", servings: 3 }
  ],
  2: [
    { meal: "breakfast" },
    { meal: "lunch", recipeId: "borshch", servings: 3 },
    { meal: "dinner", recipeId: "varenyky", servings: 4 }
  ],
  3: [
    { meal: "breakfast", recipeId: "beet-salad", servings: 2 },
    { meal: "lunch", recipeId: "varenyky", servings: 3 },
    { meal: "dinner" }
  ],
  4: [
    { meal: "breakfast" },
    { meal: "lunch", recipeId: "holubtsi", servings: 3 },
    { meal: "dinner", recipeId: "buckwheat", servings: 3 }
  ],
  5: [
    { meal: "breakfast", recipeId: "syrnyky", servings: 4 },
    { meal: "lunch" },
    { meal: "dinner", recipeId: "holubtsi", servings: 3 }
  ],
  6: [{ meal: "breakfast" }, { meal: "lunch", recipeId: "borshch", servings: 4 }, { meal: "dinner" }]
}

export const batchPrep: readonly { readonly title: Localized; readonly detail: Localized }[] = [
  {
    title: { uk: "Зварити бульйон для борщу", en: "Make the borshch broth" },
    detail: { uk: "1,5 год · на 3 дні", en: "1½ h · lasts 3 days" }
  },
  {
    title: { uk: "Наліпити вареники", en: "Fill the varenyky" },
    detail: { uk: "40 шт. · заморозити половину", en: "40 pcs · freeze half" }
  }
]

export interface ShoppingItem {
  readonly id: string
  readonly name: Localized
  readonly amount: Localized
}

export const shopping: readonly { readonly aisle: Localized; readonly items: readonly ShoppingItem[] }[] = [
  {
    aisle: { uk: "Овочі", en: "Vegetables" },
    items: [
      { id: "beet", name: { uk: "Буряк", en: "Beetroot" }, amount: { uk: "4 шт.", en: "4" } },
      { id: "potato", name: { uk: "Картопля", en: "Potatoes" }, amount: { uk: "2 кг", en: "2 kg" } },
      { id: "cabbage", name: { uk: "Капуста", en: "Cabbage" }, amount: { uk: "1 головка", en: "1 head" } },
      { id: "dill", name: { uk: "Кріп", en: "Dill" }, amount: { uk: "1 пучок", en: "1 bunch" } }
    ]
  },
  {
    aisle: { uk: "Молочне", en: "Dairy" },
    items: [
      { id: "curd", name: { uk: "Кисломолочний сир", en: "Curd cheese" }, amount: { uk: "1 кг", en: "1 kg" } },
      { id: "sour-cream", name: { uk: "Сметана 20%", en: "Sour cream 20%" }, amount: { uk: "400 г", en: "400 g" } },
      { id: "butter", name: { uk: "Вершкове масло", en: "Butter" }, amount: { uk: "200 г", en: "200 g" } }
    ]
  },
  {
    aisle: { uk: "М'ясо та риба", en: "Meat and fish" },
    items: [
      { id: "beef", name: { uk: "Яловичина на кістці", en: "Beef on the bone" }, amount: { uk: "600 г", en: "600 g" } },
      { id: "mackerel", name: { uk: "Скумбрія", en: "Mackerel" }, amount: { uk: "2 шт.", en: "2" } }
    ]
  },
  {
    aisle: { uk: "Бакалія", en: "Pantry" },
    items: [
      { id: "flour", name: { uk: "Борошно", en: "Flour" }, amount: { uk: "1 кг", en: "1 kg" } },
      { id: "buckwheat", name: { uk: "Гречка", en: "Buckwheat" }, amount: { uk: "500 г", en: "500 g" } },
      { id: "oil", name: { uk: "Олія", en: "Vegetable oil" }, amount: { uk: "1 л", en: "1 l" } }
    ]
  }
]

/** The conversation shown when the prototype opens. */
export type ChatEntry =
  | { readonly _tag: "User"; readonly text: Localized }
  | { readonly _tag: "Assistant"; readonly text: Localized; readonly recipeId?: string }
  | {
      readonly _tag: "Changes"
      readonly text: Localized
      readonly title: Localized
      readonly changes: readonly { readonly kind: Change["kind"]; readonly text: Localized }[]
    }

export const openingChat: readonly ChatEntry[] = [
  {
    _tag: "User",
    text: {
      uk: "Що приготувати на вечерю? Є картопля, цибуля і сметана.",
      en: "What can I make for dinner? I have potatoes, an onion and sour cream."
    }
  },
  {
    _tag: "Assistant",
    text: {
      uk: "З цього вийдуть деруни: пів години, і сметана якраз для подавання.",
      en: "That's deruny: half an hour, and the sour cream is just right to serve with them."
    },
    recipeId: "deruny"
  },
  {
    _tag: "User",
    text: {
      uk: "Зроби сирники на 2 порції і без цукру.",
      en: "Make the syrnyky for 2 servings, with no sugar."
    }
  },
  {
    _tag: "Changes",
    text: {
      uk: "Готово. Сирники тепер на 2 порції, без цукру; дрібка ванілі додасть аромату.",
      en: "Done. The syrnyky now serve 2, with no sugar; a pinch of vanilla keeps them fragrant."
    },
    title: { uk: "Змінено «Сирники»", en: "Changed “Syrnyky”" },
    changes: [
      { kind: "changed", text: { uk: "Порції: 4 → 2", en: "Servings: 4 → 2" } },
      { kind: "changed", text: { uk: "Кисломолочний сир: 500 г → 250 г", en: "Curd cheese: 500 g → 250 g" } },
      { kind: "removed", text: { uk: "Цукор, 2 ст. л.", en: "Sugar, 2 tbsp" } },
      { kind: "added", text: { uk: "Ваніль, дрібка", en: "Vanilla, a pinch" } }
    ]
  }
]
