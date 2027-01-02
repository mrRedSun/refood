import { AggregateVersion, type Locale, RecipeContent, RecipeId, RecipeRevisionId, type Unit } from "@refood/domain"
import { Option, Schema } from "effect"
import type { RecipePhoto, RecipeRecord } from "../../src/features/recipes/api/RecipeApi.ts"
import { photoIds, type PhotoName } from "./photos.ts"

// The demo kitchen's Recipes, invented for the README pictures, in both of the app's languages.

type Words = readonly [en: string, uk: string]
type Per100g = readonly [kcal: number, proteinG: number, fatG: number, carbsG: number]

interface DemoIngredient {
  readonly name: Words
  readonly amount?: readonly [quantity: number, unit: Unit]
  readonly grams?: number
  readonly per100g?: Per100g
}

interface DemoStep {
  readonly text: Words
  readonly minutes?: number
  readonly why?: Words
  readonly uses?: readonly number[]
  readonly hob?: "low" | "mediumLow" | "medium" | "mediumHigh" | "high"
  readonly oven?: number
}

interface DemoRecipe {
  readonly key: string
  readonly title: Words
  readonly description: Words
  readonly servings: number
  readonly prepMinutes: number
  readonly cookMinutes: number
  readonly equipment?: readonly Words[]
  readonly tips?: readonly Words[]
  readonly storage?: Words
  readonly ingredients: readonly DemoIngredient[]
  readonly steps: readonly DemoStep[]
  /** The picture in `public/photos/`, drawn for the demo. */
  readonly photo: PhotoName
}

const pick = (words: Words, locale: Locale): string => (locale === "uk" ? words[1] : words[0])

const demoRecipes: readonly DemoRecipe[] = [
  {
    key: "buckwheat",
    title: ["Buckwheat with mushrooms and onions", "Гречка з грибами та цибулею"],
    description: [
      "Toasted buckwheat with browned mushrooms and sweet onions, done in one pan.",
      "Підсмажена гречка з рум’яними грибами й солодкою цибулею в одній сковороді."
    ],
    servings: 4,
    prepMinutes: 10,
    cookMinutes: 25,
    equipment: [["frying pan, 28 cm", "сковорода, 28 см"]],
    tips: [["A spoon of sour cream on top is traditional.", "Ложка сметани зверху робить страву ще смачнішою."]],
    storage: [
      "Keeps 3 days in the fridge. Warm in a pan with a splash of water.",
      "Зберігається 3 дні в холодильнику. Розігрійте на сковороді з ложкою води."
    ],
    ingredients: [
      { name: ["buckwheat", "гречка"], amount: [300, "g"], grams: 300, per100g: [343, 13, 3.4, 72] },
      { name: ["mushrooms", "печериці"], amount: [400, "g"], grams: 400, per100g: [22, 3.1, 0.3, 3.3] },
      { name: ["onions", "цибуля"], amount: [2, "piece"], grams: 220, per100g: [40, 1.1, 0.1, 9.3] },
      { name: ["butter", "вершкове масло"], amount: [30, "g"], grams: 30, per100g: [717, 0.9, 81, 0.1] },
      { name: ["dill", "кріп"], amount: [10, "g"], grams: 10, per100g: [43, 3.5, 1.1, 7] }
    ],
    steps: [
      {
        text: [
          "Toast the buckwheat in a dry pan until it smells nutty.",
          "Підсмажте гречку на сухій сковороді, доки не запахне горіхами."
        ],
        minutes: 4,
        uses: [0],
        hob: "medium",
        why: ["Toasting keeps the grains whole and loose.", "Так крупа лишається розсипчастою."]
      },
      {
        text: [
          "Cover with 600 ml of boiling water, salt, and simmer under a lid.",
          "Залийте 600 мл окропу, посоліть і варіть під кришкою."
        ],
        minutes: 18,
        hob: "low"
      },
      {
        text: [
          "Meanwhile, brown the onions and mushrooms in the butter.",
          "Тим часом обсмажте цибулю й гриби на вершковому маслі."
        ],
        minutes: 10,
        uses: [1, 2, 3],
        hob: "mediumHigh"
      },
      {
        text: ["Fold everything together and finish with dill.", "Перемішайте все разом і посипте кропом."],
        uses: [4]
      }
    ],
    photo: "buckwheat"
  },
  {
    key: "soup",
    title: ["Chicken soup with noodles", "Курячий суп з локшиною"],
    description: [
      "A clear, golden broth with carrots, celery and thin noodles.",
      "Прозорий золотистий бульйон з морквою, селерою і тонкою локшиною."
    ],
    servings: 6,
    prepMinutes: 15,
    cookMinutes: 60,
    equipment: [["pot, 5 l", "каструля, 5 л"]],
    storage: [
      "Freezes well without the noodles. Keep the noodles apart.",
      "Добре заморожується без локшини. Локшину зберігайте окремо."
    ],
    ingredients: [
      { name: ["chicken thighs", "курячі стегна"], amount: [800, "g"], grams: 800, per100g: [177, 17, 12, 0] },
      { name: ["carrots", "морква"], amount: [2, "piece"], grams: 200, per100g: [41, 0.9, 0.2, 9.6] },
      { name: ["celery", "селера"], amount: [2, "piece"], grams: 120, per100g: [16, 0.7, 0.2, 3] },
      { name: ["egg noodles", "яєчна локшина"], amount: [150, "g"], grams: 150, per100g: [384, 14, 4.4, 71] },
      { name: ["parsley", "петрушка"], amount: [15, "g"], grams: 15, per100g: [36, 3, 0.8, 6.3] }
    ],
    steps: [
      {
        text: [
          "Cover the chicken with 3 litres of cold water and bring slowly to a simmer.",
          "Залийте курку 3 л холодної води й повільно доведіть до кипіння."
        ],
        uses: [0],
        hob: "medium",
        why: ["Starting cold gives a clearer broth.", "Холодна вода дає прозоріший бульйон."]
      },
      {
        text: ["Skim, then simmer gently.", "Зніміть піну й варіть на слабкому вогні."],
        minutes: 40,
        hob: "low"
      },
      {
        text: ["Add the carrots and celery.", "Додайте моркву й селеру."],
        minutes: 15,
        uses: [1, 2]
      },
      {
        text: [
          "Shred the chicken, add the noodles and cook until tender.",
          "Розберіть курку, додайте локшину й варіть до готовності."
        ],
        minutes: 6,
        uses: [3]
      },
      { text: ["Serve with parsley.", "Подавайте з петрушкою."], uses: [4] }
    ],
    photo: "soup"
  },
  {
    key: "syrnyky",
    title: ["Syrnyky with sour cream", "Сирники зі сметаною"],
    description: [
      "Soft curd cheese pancakes, golden outside and creamy inside.",
      "Ніжні сирники, золотисті зовні й кремові всередині."
    ],
    servings: 2,
    prepMinutes: 10,
    cookMinutes: 12,
    equipment: [["non-stick pan", "антипригарна сковорода"]],
    ingredients: [
      { name: ["curd cheese", "кисломолочний сир"], amount: [400, "g"], grams: 400, per100g: [160, 18, 9, 3] },
      { name: ["egg", "яйце"], amount: [1, "piece"], grams: 55, per100g: [143, 13, 9.5, 0.7] },
      { name: ["flour", "борошно"], amount: [3, "tbsp"], grams: 30, per100g: [364, 10, 1, 76] },
      { name: ["sugar", "цукор"], amount: [1, "tbsp"], grams: 12, per100g: [387, 0, 0, 100] },
      { name: ["sour cream", "сметана"], amount: [100, "g"], grams: 100, per100g: [193, 2.4, 20, 2.9] }
    ],
    steps: [
      {
        text: ["Mash the curd cheese with the egg and sugar.", "Розімніть сир з яйцем і цукром."],
        uses: [0, 1, 3]
      },
      {
        text: [
          "Stir in the flour and shape eight small rounds.",
          "Вмішайте борошно й сформуйте вісім невеликих сирників."
        ],
        uses: [2]
      },
      {
        text: ["Fry until golden on each side.", "Обсмажте до золотистого кольору з кожного боку."],
        minutes: 4,
        hob: "medium"
      },
      { text: ["Serve warm with sour cream.", "Подавайте теплими зі сметаною."], uses: [4] }
    ],
    photo: "syrnyky"
  },
  {
    key: "salmon",
    title: ["Baked salmon with potatoes", "Запечений лосось з картоплею"],
    description: [
      "Salmon and baby potatoes roasted on one tray with lemon and herbs.",
      "Лосось і молода картопля на одному деку з лимоном і травами."
    ],
    servings: 2,
    prepMinutes: 10,
    cookMinutes: 35,
    equipment: [["baking tray", "деко"]],
    ingredients: [
      { name: ["salmon fillet", "філе лосося"], amount: [350, "g"], grams: 350, per100g: [208, 20, 13, 0] },
      { name: ["baby potatoes", "молода картопля"], amount: [500, "g"], grams: 500, per100g: [77, 2, 0.1, 17] },
      { name: ["lemon", "лимон"], amount: [1, "piece"], grams: 100, per100g: [29, 1.1, 0.3, 9.3] },
      { name: ["olive oil", "оливкова олія"], amount: [2, "tbsp"], grams: 27, per100g: [884, 0, 100, 0] },
      { name: ["green beans", "стручкова квасоля"], amount: [200, "g"], grams: 200, per100g: [31, 1.8, 0.2, 7] }
    ],
    steps: [
      {
        text: [
          "Halve the potatoes, toss with oil and roast.",
          "Розріжте картоплю навпіл, змішайте з олією і запікайте."
        ],
        minutes: 20,
        uses: [1, 3],
        oven: 210
      },
      {
        text: [
          "Add the salmon, beans and lemon slices to the tray.",
          "Викладіть на деко лосося, квасолю й скибочки лимона."
        ],
        minutes: 14,
        uses: [0, 4, 2],
        oven: 210,
        why: ["The fish goes in late so it stays moist.", "Рибу додають пізніше, щоб вона лишилася соковитою."]
      },
      { text: ["Rest for two minutes, then serve.", "Дайте постояти дві хвилини й подавайте."], minutes: 2 }
    ],
    photo: "salmon"
  },
  {
    key: "curry",
    title: ["Red lentil curry", "Каррі з червоної сочевиці"],
    description: [
      "A quick, warming curry with coconut milk and spinach.",
      "Швидке зігрівальне каррі з кокосовим молоком і шпинатом."
    ],
    servings: 4,
    prepMinutes: 10,
    cookMinutes: 25,
    ingredients: [
      { name: ["red lentils", "червона сочевиця"], amount: [250, "g"], grams: 250, per100g: [358, 24, 2.2, 63] },
      { name: ["coconut milk", "кокосове молоко"], amount: [400, "ml"], grams: 400, per100g: [197, 2, 21, 2.8] },
      { name: ["chopped tomatoes", "томати в соку"], amount: [400, "g"], grams: 400, per100g: [21, 1, 0.2, 4] },
      { name: ["spinach", "шпинат"], amount: [100, "g"], grams: 100, per100g: [23, 2.9, 0.4, 3.6] },
      { name: ["curry paste", "паста каррі"], amount: [2, "tbsp"], grams: 30, per100g: [120, 2, 8, 10] }
    ],
    steps: [
      { text: ["Fry the curry paste for a minute.", "Обсмажте пасту каррі протягом хвилини."], uses: [4] },
      {
        text: ["Add the lentils, tomatoes and coconut milk.", "Додайте сочевицю, томати й кокосове молоко."],
        minutes: 20,
        uses: [0, 2, 1],
        hob: "mediumLow"
      },
      { text: ["Stir in the spinach until it wilts.", "Вмішайте шпинат, доки він не зів’яне."], uses: [3] }
    ],
    photo: "curry"
  },
  {
    key: "porridge",
    title: ["Oat porridge with berries", "Вівсянка з ягодами"],
    description: [
      "Creamy oats with frozen berries and a little honey.",
      "Кремова вівсянка із замороженими ягодами й трохи меду."
    ],
    servings: 2,
    prepMinutes: 2,
    cookMinutes: 8,
    ingredients: [
      { name: ["rolled oats", "вівсяні пластівці"], amount: [100, "g"], grams: 100, per100g: [379, 13, 6.5, 68] },
      { name: ["milk", "молоко"], amount: [400, "ml"], grams: 400, per100g: [50, 3.3, 2.5, 4.8] },
      { name: ["frozen berries", "заморожені ягоди"], amount: [150, "g"], grams: 150, per100g: [45, 0.8, 0.3, 10] },
      { name: ["honey", "мед"], amount: [1, "tbsp"], grams: 21, per100g: [304, 0.3, 0, 82] }
    ],
    steps: [
      {
        text: ["Simmer the oats in the milk, stirring.", "Варіть пластівці в молоці, помішуючи."],
        minutes: 6,
        uses: [0, 1],
        hob: "medium"
      },
      { text: ["Top with the berries and honey.", "Додайте зверху ягоди й мед."], uses: [2, 3] }
    ],
    photo: "porridge"
  },
  {
    key: "salad",
    title: ["Greek salad", "Грецький салат"],
    description: ["Tomatoes, cucumber, olives and feta with oregano.", "Помідори, огірок, оливки й фета з орегано."],
    servings: 2,
    prepMinutes: 10,
    cookMinutes: 0,
    ingredients: [
      { name: ["tomatoes", "помідори"], amount: [3, "piece"], grams: 360, per100g: [18, 0.9, 0.2, 3.9] },
      { name: ["cucumber", "огірок"], amount: [1, "piece"], grams: 200, per100g: [15, 0.7, 0.1, 3.6] },
      { name: ["feta", "фета"], amount: [150, "g"], grams: 150, per100g: [264, 14, 21, 4.1] },
      { name: ["olives", "оливки"], amount: [60, "g"], grams: 60, per100g: [115, 0.8, 11, 6] }
    ],
    steps: [
      {
        text: ["Cut the vegetables into large pieces.", "Наріжте овочі великими шматками."],
        uses: [0, 1]
      },
      {
        text: ["Top with olives and a slab of feta.", "Викладіть зверху оливки й шматок фети."],
        uses: [3, 2]
      }
    ],
    photo: "salad"
  }
]

const uuid = (n: number, tail: string) => `${String(n).padStart(8, "0")}-d3e0-4a11-8b22-${tail}`

export type RecipeKey = "buckwheat" | "soup" | "syrnyky" | "salmon" | "curry" | "porridge" | "salad"

const index = (key: RecipeKey): number => demoRecipes.findIndex((recipe) => recipe.key === key)

export const demoRecipeId = (key: RecipeKey): RecipeId => RecipeId.make(uuid(index(key) + 1, "000000000001"))

const decodeContent = Schema.decodeUnknownSync(RecipeContent)

const contentOf = (recipe: DemoRecipe, locale: Locale): RecipeContent =>
  decodeContent({
    title: pick(recipe.title, locale),
    locale,
    servings: recipe.servings,
    description: pick(recipe.description, locale),
    prepMinutes: recipe.prepMinutes,
    cookMinutes: recipe.cookMinutes,
    totalMinutes: recipe.prepMinutes + recipe.cookMinutes,
    ...(recipe.equipment === undefined ? {} : { equipment: recipe.equipment.map((words) => pick(words, locale)) }),
    ...(recipe.tips === undefined ? {} : { tips: recipe.tips.map((words) => pick(words, locale)) }),
    ...(recipe.storage === undefined ? {} : { storage: pick(recipe.storage, locale) }),
    ingredients: recipe.ingredients.map((ingredient) => ({
      name: pick(ingredient.name, locale),
      amount: ingredient.amount === undefined ? null : { quantity: ingredient.amount[0], unit: ingredient.amount[1] },
      confidence: null,
      grams: ingredient.grams ?? null,
      nutrition:
        ingredient.per100g === undefined
          ? null
          : {
              kcal: ingredient.per100g[0],
              proteinG: ingredient.per100g[1],
              fatG: ingredient.per100g[2],
              carbsG: ingredient.per100g[3]
            }
    })),
    steps: recipe.steps.map((step) => ({
      text: pick(step.text, locale),
      timerSeconds: step.minutes === undefined ? null : step.minutes * 60,
      ...(step.why === undefined ? {} : { why: pick(step.why, locale) }),
      ...(step.uses === undefined ? {} : { uses: step.uses.map((ingredient) => ({ ingredient })) }),
      ...(step.hob === undefined ? {} : { heat: { _tag: "Hob", level: step.hob } }),
      ...(step.oven === undefined ? {} : { heat: { _tag: "Oven", celsius: step.oven } })
    }))
  })

/** The address a demo picture is served at, beside the demo page. */
export const photoUrl = (name: string): string => `./photos/${name}.jpg`

const photoOf = (recipe: DemoRecipe): RecipePhoto => ({
  url: photoUrl(recipe.photo),
  thumbnailUrl: photoUrl(recipe.photo),
  license: "CC0",
  author: Option.none(),
  sourceUrl: Option.none()
})

/** A demo Recipe's picture as a chat card names it: stored media, served at /media by the demo page. */
export const demoImage = (key: RecipeKey) => {
  const recipe = demoRecipes[index(key)]
  if (recipe === undefined) throw new Error(`The demo kitchen has no ${key}.`)
  return { mediaId: photoIds[recipe.photo], source: "upload", license: "CC0", sourceUrl: null, author: null }
}

/** Every demo Recipe, in `locale`. */
export const demoKitchen = (locale: Locale): readonly RecipeRecord[] =>
  demoRecipes.map((recipe, n) => ({
    id: RecipeId.make(uuid(n + 1, "000000000001")),
    revisionId: RecipeRevisionId.make(uuid(n + 1, "000000000002")),
    version: AggregateVersion.make(1),
    content: contentOf(recipe, locale),
    photo: Option.some(photoOf(recipe))
  }))

/** Energy and macros of one serving, from the ingredient figures. */
export const perServing = (recipe: RecipeRecord) => {
  const sum = { kcal: 0, proteinG: 0, fatG: 0, carbsG: 0 }
  for (const ingredient of recipe.content.ingredients) {
    if (Option.isNone(ingredient.grams) || Option.isNone(ingredient.nutrition)) continue
    const grams = ingredient.grams.value
    const per100g = ingredient.nutrition.value
    sum.kcal += (per100g.kcal * grams) / 100
    sum.proteinG += (per100g.proteinG * grams) / 100
    sum.fatG += (per100g.fatG * grams) / 100
    sum.carbsG += (per100g.carbsG * grams) / 100
  }
  const servings = recipe.content.servings
  return {
    kcal: Math.round(sum.kcal / servings),
    proteinG: Math.round(sum.proteinG / servings),
    fatG: Math.round(sum.fatG / servings),
    carbsG: Math.round(sum.carbsG / servings)
  }
}
