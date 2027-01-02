import type { Locale } from "@refood/domain"

/**
 * Invented sample data for the meal prep mock-ups: one Sunday of cooking for two people. Nothing here
 * is a proposal for the domain model.
 */
export type Text = Readonly<Record<Locale, string>>

const say = (en: string, uk: string): Text => ({ en, uk })
const g = (amount: number): Text => say(`${String(amount)} g`, `${String(amount)} г`)
const ml = (amount: number): Text => say(`${String(amount)} ml`, `${String(amount)} мл`)
const piece = (amount: string): Text => say(amount, amount)
const tbsp = (amount: number): Text => say(`${String(amount)} tbsp`, `${String(amount)} ст. л.`)
const tsp = (amount: number): Text => say(`${String(amount)} tsp`, `${String(amount)} ч. л.`)

export type DishId = "soup" | "schnitzel" | "curry" | "bowls" | "sauce"
export type Outcome = "cooked" | "prepped" | "extra"

export interface PrepDish {
  readonly id: DishId
  readonly name: Text
  /** What fits beside a clock. */
  readonly short: Text
  readonly outcome: Outcome
  readonly makes: Text
  readonly meals: Text
  /** What is left to do on the day. */
  readonly onTheDay: Text
  /** How it differs from its Recipe. */
  readonly differs: Text
}

export const prepDishes: readonly PrepDish[] = [
  {
    id: "soup",
    name: say("Tomato and lentil soup", "Томатний суп із сочевицею"),
    short: say("Soup", "Суп"),
    outcome: "cooked",
    makes: say("6 portions", "6 порцій"),
    meals: say("Monday, Wednesday and Friday lunch", "Обід у понеділок, середу та п’ятницю"),
    onTheDay: say("Reheat, 5 min", "Розігріти, 5 хв"),
    differs: say(
      "One and a half times the recipe. Friday’s portions are frozen.",
      "У півтора раза більше, ніж у рецепті. Порції на п’ятницю заморожуємо."
    )
  },
  {
    id: "schnitzel",
    name: say("Crispy chicken schnitzel", "Хрусткий курячий шніцель"),
    short: say("Schnitzel", "Шніцель"),
    outcome: "prepped",
    makes: say("2 portions", "2 порції"),
    meals: say("Monday dinner", "Вечеря в понеділок"),
    onTheDay: say("Fry, 12 min", "Посмажити, 12 хв"),
    differs: say(
      "Breaded today, fried on Monday, so the crust stays crisp.",
      "Сьогодні лише паніруємо, смажимо в понеділок, щоб скоринка хрустіла."
    )
  },
  {
    id: "curry",
    name: say("Chicken curry with rice", "Куряче карі з рисом"),
    short: say("Curry", "Карі"),
    outcome: "cooked",
    makes: say("2 portions", "2 порції"),
    meals: say("Tuesday dinner", "Вечеря у вівторок"),
    onTheDay: say("Reheat, 6 min", "Розігріти, 6 хв"),
    differs: say(
      "The chicken is roasted with the rest and goes in last. Our tomato sauce replaces tinned tomatoes.",
      "Курку запікаємо разом із рештою й додаємо наприкінці. Замість консервованих томатів наш соус."
    )
  },
  {
    id: "bowls",
    name: say("Chicken and rice bowls", "Боули з куркою та рисом"),
    short: say("Bowls", "Боули"),
    outcome: "cooked",
    makes: say("2 portions", "2 порції"),
    meals: say("Wednesday dinner", "Вечеря в середу"),
    onTheDay: say("Reheat and assemble, 5 min", "Розігріти й скласти, 5 хв"),
    differs: say(
      "The chicken is roasted, not fried in a pan, with the seasoning all three dishes share.",
      "Курку запікаємо, а не смажимо, з приправами, спільними для трьох страв."
    )
  },
  {
    id: "sauce",
    name: say("Tomato sauce", "Томатний соус"),
    short: say("Sauce", "Соус"),
    outcome: "extra",
    makes: say("1.2 litres", "1,2 літра"),
    meals: say("300 ml for the curry, 900 ml for the freezer", "300 мл у карі, 900 мл у морозилку"),
    onTheDay: say("Ready for pasta or pizza", "Готовий для пасти чи піци"),
    differs: say(
      "900 ml extra, as you asked. Not planned for a meal yet.",
      "900 мл про запас, як ви просили. Поки не в плані."
    )
  }
]

export const dishOf = (id: DishId): PrepDish => {
  const found = prepDishes.find((dish) => dish.id === id)
  if (found === undefined) throw new Error(`The sample has no dish ${id}.`)
  return found
}

export type Place = "oven" | "hob"
export type RunId = "sauce" | "chicken" | "soup" | "rice" | "curry"

/** Something that cooks by itself while the cook does other steps. */
export interface Run {
  readonly id: RunId
  readonly name: Text
  readonly place: Place
  readonly where: Text
  readonly dishes: readonly DishId[]
  readonly minutes: number
  /** The step that starts it, and the step before which it is expected to end. */
  readonly from: number
  readonly until: number
  /** What to do when its time is up. */
  readonly then: Text
  readonly check: Text
}

export const runs: readonly Run[] = [
  {
    id: "sauce",
    name: say("Tomato sauce", "Томатний соус"),
    place: "hob",
    where: say("Big pot, low heat", "Велика каструля, малий вогонь"),
    dishes: ["sauce"],
    minutes: 45,
    from: 1,
    until: 9,
    then: say("Take the sauce off the heat", "Зняти соус з вогню"),
    check: say(
      "A spoon drawn through it leaves a trail. Stir in the basil.",
      "Ложка лишає слід на дні. Додати базилік."
    )
  },
  {
    id: "chicken",
    name: say("Roast chicken", "Запечена курка"),
    place: "oven",
    where: say("Oven, 200 °C", "Духовка, 200 °C"),
    dishes: ["curry", "bowls"],
    minutes: 25,
    from: 3,
    until: 7,
    then: say("Take the chicken out of the oven", "Дістати курку з духовки"),
    check: say(
      "74 °C in the thickest piece. Leave it on the tray to rest.",
      "74 °C у найтовщому шматку. Лишити на деку відпочити."
    )
  },
  {
    id: "soup",
    name: say("Lentil soup", "Суп із сочевицею"),
    place: "hob",
    where: say("Second pot, lid ajar", "Друга каструля, кришка трохи зсунута"),
    dishes: ["soup"],
    minutes: 30,
    from: 4,
    until: 9,
    then: say("Turn off the soup", "Вимкнути суп"),
    check: say("The lentils are soft all the way through.", "Сочевиця повністю м’яка.")
  },
  {
    id: "rice",
    name: say("Rice", "Рис"),
    place: "hob",
    where: say("Small pot, lid on", "Мала каструля під кришкою"),
    dishes: ["curry", "bowls"],
    minutes: 15,
    from: 6,
    until: 9,
    then: say("Take the rice off the heat", "Зняти рис з вогню"),
    check: say("Keep the lid on for 5 more minutes.", "Не відкривати ще 5 хвилин.")
  },
  {
    id: "curry",
    name: say("Curry", "Карі"),
    place: "hob",
    where: say("Frying pan, low heat", "Сковорода, малий вогонь"),
    dishes: ["curry"],
    minutes: 10,
    from: 7,
    until: 10,
    then: say("Turn off the curry", "Вимкнути карі"),
    check: say("Thick enough to coat a spoon.", "Соус обволікає ложку.")
  }
]

export interface StepUse {
  readonly dish: DishId
  readonly amount: Text
}

export interface StepFood {
  readonly amount: Text
  readonly name: Text
  /** How it is cut or where it comes from. */
  readonly hint?: Text
  /** Which dish takes how much; one entry when it all goes into one. */
  readonly uses: readonly StepUse[]
}

/** Something to do; with minutes where the hands wait for a clock of its own. */
export type StepAction = Text & { readonly minutes?: number }

export interface PrepStep {
  readonly title: Text
  readonly minutes: number
  readonly section: Text
  readonly dishes: readonly DishId[]
  readonly foods: readonly StepFood[]
  readonly actions: readonly StepAction[]
  readonly note?: Text
}

const all = (dish: DishId, amount: Text, name: Text, hint?: Text): StepFood => ({
  amount,
  name,
  uses: [{ dish, amount }],
  ...(hint === undefined ? {} : { hint })
})

const first = say("Get it all going", "Запускаємо все")
const middle = say("While it cooks", "Поки готується")
const end = say("Bring it together", "Збираємо докупи")

export const steps: readonly PrepStep[] = [
  {
    title: say("Chop all the vegetables", "Нарізати всі овочі"),
    minutes: 12,
    section: first,
    dishes: ["soup", "sauce", "curry", "bowls"],
    foods: [
      {
        amount: piece("5"),
        name: say("onions", "цибулини"),
        hint: say("diced, the last one in thin rings", "кубиками, останню тонкими кільцями"),
        uses: [
          { dish: "sauce", amount: piece("2") },
          { dish: "soup", amount: piece("1") },
          { dish: "curry", amount: piece("1") },
          { dish: "bowls", amount: piece("1") }
        ]
      },
      {
        amount: piece("10"),
        name: say("garlic cloves", "зубчиків часнику"),
        hint: say("finely chopped", "дрібно"),
        uses: [
          { dish: "sauce", amount: piece("5") },
          { dish: "soup", amount: piece("3") },
          { dish: "curry", amount: piece("2") }
        ]
      },
      all("soup", piece("3"), say("carrots", "моркви"), say("small cubes", "дрібними кубиками")),
      all("soup", piece("2"), say("celery stalks", "стебла селери"), say("small cubes", "дрібними кубиками")),
      all("curry", g(20), say("ginger", "імбиру"), say("grated", "натертого"))
    ],
    actions: [
      say("Turn the oven on to 200 °C.", "Увімкнути духовку на 200 °C."),
      say("Chop everything, one vegetable at a time.", "Нарізати все, овоч за овочем."),
      say("Make one pile for each dish.", "Розкласти купками: по одній на страву.")
    ],
    note: say(
      "Four bowls or one long board keep the piles apart.",
      "Чотири миски або довга дошка не дадуть купкам змішатися."
    )
  },
  {
    title: say("Start the tomato sauce", "Поставити томатний соус"),
    minutes: 6,
    section: first,
    dishes: ["sauce"],
    foods: [
      all("sauce", tbsp(4), say("olive oil", "оливкової олії")),
      all("sauce", piece("2"), say("onions", "цибулини"), say("diced, from step 1", "кубиками, з кроку 1")),
      all("sauce", piece("5"), say("garlic cloves", "зубчиків часнику"), say("from step 1", "з кроку 1")),
      all("sauce", g(1600), say("tinned tomatoes", "консервованих томатів")),
      all("sauce", tsp(2), say("salt", "солі"))
    ],
    actions: [
      { ...say("Soften the onion in the oil for 4 minutes.", "Пасерувати цибулю на олії 4 хвилини."), minutes: 4 },
      say("Add the garlic, then the tomatoes and salt.", "Додати часник, потім томати й сіль."),
      say("Bring to a simmer, then turn the heat to low.", "Довести до кипіння і зменшити вогонь до малого.")
    ],
    note: say("Stir it whenever you pass the hob.", "Помішуйте щоразу, як проходите повз плиту.")
  },
  {
    title: say("Season all the chicken", "Приправити всю курку"),
    minutes: 6,
    section: first,
    dishes: ["schnitzel", "curry", "bowls"],
    foods: [
      {
        amount: g(1200),
        name: say("chicken fillet", "курячого філе"),
        uses: [
          { dish: "curry", amount: g(400) },
          { dish: "bowls", amount: g(400) },
          { dish: "schnitzel", amount: g(400) }
        ]
      },
      {
        amount: tbsp(3),
        name: say("olive oil", "оливкової олії"),
        uses: []
      },
      { amount: tsp(2), name: say("sweet paprika", "солодкої паприки"), uses: [] },
      { amount: tsp(2), name: say("salt", "солі"), uses: [] }
    ],
    actions: [
      say("Rub all the chicken with the oil, paprika and salt.", "Натерти всю курку олією, паприкою та сіллю."),
      say("Put 800 g on a tray in one layer.", "800 г викласти на деко в один шар."),
      say("Keep 400 g aside for the schnitzels.", "400 г відкласти на шніцелі.")
    ]
  },
  {
    title: say("Put the chicken in the oven", "Поставити курку в духовку"),
    minutes: 3,
    section: first,
    dishes: ["curry", "bowls"],
    foods: [
      {
        amount: g(800),
        name: say("seasoned chicken", "приправленої курки"),
        uses: [
          { dish: "curry", amount: g(400) },
          { dish: "bowls", amount: g(400) }
        ]
      }
    ],
    actions: [
      say("Middle shelf, 200 °C.", "Середній рівень, 200 °C."),
      say("Wash the board, the knife and your hands.", "Помити дошку, ніж і руки.")
    ]
  },
  {
    title: say("Start the soup", "Поставити суп"),
    minutes: 8,
    section: first,
    dishes: ["soup"],
    foods: [
      all("soup", tbsp(2), say("olive oil", "оливкової олії")),
      all("soup", say("1 pile", "1 купка"), say("soup vegetables", "овочів на суп"), say("from step 1", "з кроку 1")),
      all("soup", g(300), say("red lentils", "червоної сочевиці")),
      all("soup", g(400), say("tinned tomatoes", "консервованих томатів")),
      all("soup", ml(1500), say("vegetable stock", "овочевого бульйону"))
    ],
    actions: [
      { ...say("Fry the vegetables in the oil for 5 minutes.", "Обсмажити овочі на олії 5 хвилин."), minutes: 5 },
      say("Add the lentils, tomatoes and stock.", "Додати сочевицю, томати й бульйон."),
      say("Bring to a boil, then turn the heat to low.", "Довести до кипіння і зменшити вогонь до малого.")
    ]
  },
  {
    title: say("Bread the schnitzels", "Запанірувати шніцелі"),
    minutes: 12,
    section: middle,
    dishes: ["schnitzel"],
    foods: [
      all(
        "schnitzel",
        g(400),
        say("seasoned chicken", "приправленої курки"),
        say("set aside in step 3", "відкладеної в кроці 3")
      ),
      all("schnitzel", g(60), say("flour", "борошна")),
      all("schnitzel", piece("2"), say("eggs", "яйця"), say("beaten", "збиті")),
      all("schnitzel", g(120), say("breadcrumbs", "панірувальних сухарів"))
    ],
    actions: [
      say("Cut into 4 pieces and pound them 1 cm thin.", "Розрізати на 4 шматки й відбити до 1 см."),
      say("Coat each in flour, then egg, then breadcrumbs.", "Обваляти в борошні, потім у яйці, потім у сухарях."),
      say(
        "Lay them in a flat container, cover, and put in the fridge.",
        "Викласти у плаский контейнер, накрити й поставити в холодильник."
      )
    ],
    note: say(
      "Use one hand for the egg and the other for the dry bowls.",
      "Одна рука для яйця, інша для борошна й сухарів."
    )
  },
  {
    title: say("Cook the rice", "Поставити рис"),
    minutes: 4,
    section: middle,
    dishes: ["curry", "bowls"],
    foods: [
      {
        amount: g(300),
        name: say("basmati rice", "рису басматі"),
        uses: [
          { dish: "curry", amount: g(150) },
          { dish: "bowls", amount: g(150) }
        ]
      },
      { amount: ml(450), name: say("water", "води"), uses: [] },
      { amount: tsp(1), name: say("salt", "солі"), uses: [] }
    ],
    actions: [
      say("Rinse the rice until the water runs clear.", "Промити рис, доки вода не стане прозорою."),
      say("Bring it to a boil with the water and salt.", "Довести до кипіння з водою та сіллю."),
      say("Lid on, lowest heat.", "Накрити кришкою, найменший вогонь.")
    ]
  },
  {
    title: say("Make the curry base", "Приготувати основу для карі"),
    minutes: 9,
    section: middle,
    dishes: ["curry"],
    foods: [
      all(
        "curry",
        say("1 pile", "1 купка"),
        say("curry vegetables", "овочів на карі"),
        say("from step 1", "з кроку 1")
      ),
      all("curry", tbsp(2), say("curry paste", "пасти карі")),
      all(
        "curry",
        ml(300),
        say("tomato sauce", "томатного соусу"),
        say("ladle it from the big pot", "зачерпнути з великої каструлі")
      ),
      all("curry", ml(200), say("coconut milk", "кокосового молока"))
    ],
    actions: [
      {
        ...say("Fry the onion, garlic and ginger for 3 minutes.", "Смажити цибулю, часник та імбир 3 хвилини."),
        minutes: 3
      },
      say("Add the curry paste and stir for 1 minute.", "Додати пасту карі й мішати 1 хвилину."),
      say("Pour in the sauce and coconut milk. Low heat.", "Влити соус і кокосове молоко. Малий вогонь.")
    ]
  },
  {
    title: say("Make the toppings for the bowls", "Приготувати топінги до боулів"),
    minutes: 7,
    section: middle,
    dishes: ["bowls"],
    foods: [
      all("bowls", piece("1"), say("onion", "цибулина"), say("in rings, from step 1", "кільцями, з кроку 1")),
      all("bowls", tbsp(3), say("vinegar", "оцту")),
      all("bowls", g(200), say("Greek yoghurt", "грецького йогурту")),
      all("bowls", piece("½"), say("lemon", "лимона"), say("juice only", "лише сік"))
    ],
    actions: [
      say("Cover the onion with the vinegar and a pinch of salt.", "Залити цибулю оцтом, додати дрібку солі."),
      say("Mix the yoghurt with the lemon juice.", "Змішати йогурт із лимонним соком.")
    ]
  },
  {
    title: say("Cut the roast chicken", "Нарізати запечену курку"),
    minutes: 6,
    section: end,
    dishes: ["curry", "bowls"],
    foods: [
      {
        amount: say("2 halves", "2 половини"),
        name: say("roast chicken", "запеченої курки"),
        uses: [
          { dish: "curry", amount: say("half", "половина") },
          { dish: "bowls", amount: say("half", "половина") }
        ]
      }
    ],
    actions: [
      say("Cube one half and stir it into the curry.", "Одну половину нарізати кубиками й додати в карі."),
      say("Slice the other half for the bowls.", "Другу нарізати скибками для боулів.")
    ]
  },
  {
    title: say("Blend the soup", "Збити суп"),
    minutes: 5,
    section: end,
    dishes: ["soup"],
    foods: [all("soup", piece("½"), say("lemon", "лимона"), say("juice only", "лише сік"))],
    actions: [
      say("Blend half of it, so some lentils stay whole.", "Збити половину, щоб частина сочевиці лишилася цілою."),
      say("Season with lemon juice and salt.", "Приправити лимонним соком і сіллю.")
    ]
  },
  {
    title: say("Let everything cool", "Усе остудити"),
    minutes: 10,
    section: end,
    dishes: ["soup", "curry", "bowls", "sauce"],
    foods: [],
    actions: [
      say("Move the food into shallow containers, lids off.", "Перекласти в неглибокі контейнери, без кришок."),
      say("Spread the rice out first: it must cool fastest.", "Спершу розкласти рис: він має охолонути найшвидше."),
      say("Wash up while it cools.", "Помити посуд, поки охолоджується.")
    ],
    note: say("Everything goes into the fridge within an hour.", "Протягом години все має бути в холодильнику.")
  }
]

export const totalMinutes = 105

export interface Equipment {
  readonly name: Text
  readonly count: number
}

export const equipment: readonly Equipment[] = [
  { name: say("Large pot, 4 l", "Велика каструля, 4 л"), count: 1 },
  { name: say("Pot, 3 l", "Каструля, 3 л"), count: 1 },
  { name: say("Small pot with a lid", "Мала каструля з кришкою"), count: 1 },
  { name: say("Deep frying pan", "Глибока сковорода"), count: 1 },
  { name: say("Baking tray", "Деко"), count: 1 },
  { name: say("Hand blender", "Занурювальний блендер"), count: 1 },
  { name: say("Containers", "Контейнери"), count: 9 }
]

export type MealName = "breakfast" | "lunch" | "dinner"
export type MealState = "uncooked" | "prepped" | "cooked"

export interface PlannedMeal {
  readonly id: string
  /** Monday is 0. */
  readonly day: number
  readonly meal: MealName
  readonly name: Text
  readonly dish: DishId | "pasta"
  /** Its state once the meal prep is done. */
  readonly after: MealState
  readonly todo: Text
  /** What cooking it from nothing takes, before the meal prep. */
  readonly whole: Text
  /** Something to remember the evening before. */
  readonly ahead?: Text
}

const soupMeal = { dish: "soup", meal: "lunch", name: dishOf("soup").name, after: "cooked" } as const

export const meals: readonly PlannedMeal[] = [
  {
    ...soupMeal,
    id: "mon-lunch",
    day: 0,
    todo: say("Reheat, 5 min", "Розігріти, 5 хв"),
    whole: say("Cook, 45 min", "Готувати, 45 хв")
  },
  {
    id: "mon-dinner",
    day: 0,
    meal: "dinner",
    dish: "schnitzel",
    name: dishOf("schnitzel").name,
    after: "prepped",
    todo: say("Finish, 12 min", "Доготувати, 12 хв"),
    whole: say("Cook, 35 min", "Готувати, 35 хв")
  },
  {
    id: "tue-dinner",
    day: 1,
    meal: "dinner",
    dish: "curry",
    name: dishOf("curry").name,
    after: "cooked",
    todo: say("Reheat, 6 min", "Розігріти, 6 хв"),
    whole: say("Cook, 50 min", "Готувати, 50 хв")
  },
  {
    ...soupMeal,
    id: "wed-lunch",
    day: 2,
    todo: say("Reheat, 5 min", "Розігріти, 5 хв"),
    whole: say("Cook, 45 min", "Готувати, 45 хв")
  },
  {
    id: "wed-dinner",
    day: 2,
    meal: "dinner",
    dish: "bowls",
    name: dishOf("bowls").name,
    after: "cooked",
    todo: say("Reheat, 5 min", "Розігріти, 5 хв"),
    whole: say("Cook, 40 min", "Готувати, 40 хв")
  },
  {
    id: "thu-dinner",
    day: 3,
    meal: "dinner",
    dish: "pasta",
    name: say("Fresh pasta with courgette", "Свіжа паста з кабачком"),
    after: "uncooked",
    todo: say("Cook, 20 min", "Готувати, 20 хв"),
    whole: say("Cook, 20 min", "Готувати, 20 хв")
  },
  {
    ...soupMeal,
    id: "fri-lunch",
    day: 4,
    todo: say("Reheat, 10 min", "Розігріти, 10 хв"),
    whole: say("Cook, 45 min", "Готувати, 45 хв"),
    ahead: say("In the freezer: take it out on Thursday", "У морозилці: дістати в четвер")
  }
]

/** The meal that stays out of the cooking ahead. */
export const freshMeal = { name: say("Fresh pasta with courgette", "Свіжа паста з кабачком") } as const

/** Monday of the sample week, and the Sunday before it, when the cooking is. */
export const weekStart = Date.UTC(2027, 0, 4)
export const prepDay = Date.UTC(2027, 0, 3)
export const dayAt = (day: number): number => weekStart + day * 86_400_000

export type Cold = "fridge" | "freezer"

export interface StoreItem {
  readonly id: string
  readonly dish: DishId
  readonly name: Text
  readonly amount: Text
  /** What it is for, or that it is for nothing yet. */
  readonly use: Text
  readonly place: Cold
  /** Days it keeps in each place; 0 where it should not go. */
  readonly keeps: Readonly<Record<Cold, number>>
  /** Set when the other place would not keep it until its meal. */
  readonly needs?: { readonly days: number; readonly late: Text }
  readonly containers: { readonly together: Text; readonly apart: Text }
}

const box = (count: number): Text =>
  say(
    count === 1 ? "1 container" : `${String(count)} containers`,
    count === 1 ? "1 контейнер" : `${String(count)} контейнери`
  )

export const storeItems: readonly StoreItem[] = [
  {
    id: "schnitzel",
    dish: "schnitzel",
    name: say("Breaded schnitzels, raw", "Паніровані шніцелі, сирі"),
    amount: say("4 pieces", "4 шматки"),
    use: say("Monday dinner", "Вечеря в понеділок"),
    place: "fridge",
    keeps: { fridge: 1, freezer: 60 },
    containers: { together: box(1), apart: box(2) }
  },
  {
    id: "soup",
    dish: "soup",
    name: say("Lentil soup", "Суп із сочевицею"),
    amount: say("4 portions", "4 порції"),
    use: say("Monday and Wednesday lunch", "Обід у понеділок і середу"),
    place: "fridge",
    keeps: { fridge: 3, freezer: 90 },
    containers: { together: box(1), apart: box(4) }
  },
  {
    id: "soup-frozen",
    dish: "soup",
    name: say("Lentil soup", "Суп із сочевицею"),
    amount: say("2 portions", "2 порції"),
    use: say("Friday lunch", "Обід у п’ятницю"),
    place: "freezer",
    keeps: { fridge: 3, freezer: 90 },
    needs: { days: 5, late: say("That is before Friday lunch.", "Це раніше, ніж обід у п’ятницю.") },
    containers: { together: box(1), apart: box(2) }
  },
  {
    id: "curry",
    dish: "curry",
    name: say("Curry and rice", "Карі та рис"),
    amount: say("2 portions", "2 порції"),
    use: say("Tuesday dinner", "Вечеря у вівторок"),
    place: "fridge",
    keeps: { fridge: 3, freezer: 60 },
    containers: {
      together: say("2 containers: curry and rice", "2 контейнери: карі та рис"),
      apart: say("4 containers: curry and rice each twice", "4 контейнери: карі та рис по два")
    }
  },
  {
    id: "bowls",
    dish: "bowls",
    name: say("Chicken, rice and toppings", "Курка, рис і топінги"),
    amount: say("2 portions", "2 порції"),
    use: say("Wednesday dinner", "Вечеря в середу"),
    place: "fridge",
    keeps: { fridge: 3, freezer: 60 },
    containers: {
      together: say("3 containers: chicken, rice, cold toppings", "3 контейнери: курка, рис, холодні топінги"),
      apart: say("4 containers: warm and cold each twice", "4 контейнери: тепле й холодне по два")
    }
  },
  {
    id: "sauce",
    dish: "sauce",
    name: say("Tomato sauce", "Томатний соус"),
    amount: ml(900),
    use: say("Not planned yet", "Ще не заплановано"),
    place: "freezer",
    keeps: { fridge: 5, freezer: 90 },
    containers: { together: box(1), apart: box(3) }
  }
]

export interface FinishStep {
  readonly title: Text
  readonly detail: Text
  readonly minutes?: number
}

/** The short guide of the one Prepped meal. */
export const finishing = {
  dish: dishOf("schnitzel"),
  minutes: 12,
  ready: [
    {
      amount: say("4", "4"),
      name: say("breaded schnitzels", "паніровані шніцелі"),
      where: say("Fridge, top shelf", "Холодильник, верхня полиця")
    }
  ],
  also: [
    { amount: ml(150), name: say("sunflower oil", "соняшникової олії") },
    { amount: say("1", "1"), name: say("lemon", "лимон") },
    { amount: say("1", "1"), name: say("cucumber", "огірок") }
  ],
  done: say("Seasoned, pounded and breaded on Sunday.", "У неділю приправлено, відбито й запаніровано."),
  steps: [
    {
      title: say("Heat the oil", "Розігріти олію"),
      detail: say(
        "1 cm deep, medium-high heat. A breadcrumb should sizzle at once.",
        "Шар 1 см, вогонь вище середнього. Крихта паніровки має одразу зашипіти."
      ),
      minutes: 3
    },
    {
      title: say("Fry the first side", "Обсмажити з першого боку"),
      detail: say("All four together, until deep golden.", "Усі чотири разом, до рум’яної скоринки."),
      minutes: 4
    },
    {
      title: say("Turn and fry the second side", "Перевернути й смажити з іншого боку"),
      detail: say("74 °C inside, no pink in the middle.", "74 °C усередині, без рожевого."),
      minutes: 4
    },
    {
      title: say("Drain and serve", "Обсушити й подавати"),
      detail: say(
        "On kitchen paper, with salt, lemon and sliced cucumber.",
        "На паперовому рушнику, із сіллю, лимоном і нарізаним огірком."
      )
    }
  ] satisfies readonly FinishStep[]
} as const

export interface PantryFood {
  readonly id: string
  readonly name: Text
  readonly amount: Text
  /** Set for food that was cooked or prepared at home. */
  readonly made?: {
    readonly dish: DishId
    readonly state: MealState
    readonly keepsUntil: number
    readonly reserved?: Text
    readonly how: Text
  }
}

const until = (days: number): number => prepDay + days * 86_400_000

export const pantry: Readonly<Record<"fridge" | "freezer" | "cupboard", readonly PantryFood[]>> = {
  fridge: [
    {
      id: "p-schnitzel",
      name: say("Breaded schnitzels, raw", "Паніровані шніцелі, сирі"),
      amount: say("4 pieces", "4 шматки"),
      made: {
        dish: "schnitzel",
        state: "prepped",
        keepsUntil: until(1),
        reserved: say("for Monday dinner", "на вечерю в понеділок"),
        how: say(
          "Fry in 1 cm of oil, 4 minutes on each side.",
          "Смажити в шарі олії 1 см, по 4 хвилини з кожного боку."
        )
      }
    },
    {
      id: "p-curry",
      name: say("Curry and rice", "Карі та рис"),
      amount: say("2 portions", "2 порції"),
      made: {
        dish: "curry",
        state: "cooked",
        keepsUntil: until(3),
        reserved: say("for Tuesday dinner", "на вечерю у вівторок"),
        how: say(
          "Reheat in a pan with a splash of water, 6 minutes.",
          "Розігріти на сковороді з ложкою води, 6 хвилин."
        )
      }
    },
    {
      id: "p-soup",
      name: say("Lentil soup", "Суп із сочевицею"),
      amount: say("2 portions", "2 порції"),
      made: {
        dish: "soup",
        state: "cooked",
        keepsUntil: until(3),
        reserved: say("for Wednesday lunch", "на обід у середу"),
        how: say("Reheat until it bubbles, 5 minutes.", "Розігріти до кипіння, 5 хвилин.")
      }
    },
    {
      id: "p-bowls",
      name: say("Chicken, rice and toppings", "Курка, рис і топінги"),
      amount: say("2 portions", "2 порції"),
      made: {
        dish: "bowls",
        state: "cooked",
        keepsUntil: until(3),
        reserved: say("for Wednesday dinner", "на вечерю в середу"),
        how: say(
          "Reheat the chicken and rice. Add the toppings cold.",
          "Розігріти курку та рис. Топінги класти холодними."
        )
      }
    },
    { id: "milk", name: say("Milk", "Молоко"), amount: say("1 l", "1 л") },
    { id: "eggs", name: say("Eggs", "Яйця"), amount: say("6", "6") },
    { id: "yoghurt", name: say("Greek yoghurt", "Грецький йогурт"), amount: g(150) },
    { id: "courgette", name: say("Courgettes", "Кабачки"), amount: say("2", "2") }
  ],
  freezer: [
    {
      id: "p-sauce",
      name: say("Tomato sauce", "Томатний соус"),
      amount: ml(900),
      made: {
        dish: "sauce",
        state: "prepped",
        keepsUntil: until(90),
        how: say(
          "Warm it from frozen in a covered pot, 12 minutes. Enough for three pasta dinners for two.",
          "Розігріти замороженим у каструлі під кришкою, 12 хвилин. Вистачить на три вечері з пастою на двох."
        )
      }
    },
    {
      id: "p-soup-frozen",
      name: say("Lentil soup", "Суп із сочевицею"),
      amount: say("2 portions", "2 порції"),
      made: {
        dish: "soup",
        state: "cooked",
        keepsUntil: until(90),
        reserved: say("for Friday lunch", "на обід у п’ятницю"),
        how: say("Thaw in the fridge overnight, then reheat.", "Розморозити за ніч у холодильнику, потім розігріти.")
      }
    },
    { id: "peas", name: say("Peas", "Горошок"), amount: g(400) },
    { id: "berries", name: say("Berries", "Ягоди"), amount: g(300) }
  ],
  cupboard: [
    { id: "rice", name: say("Basmati rice", "Рис басматі"), amount: g(700) },
    { id: "pasta", name: say("Spaghetti", "Спагеті"), amount: g(500) },
    { id: "lentils", name: say("Red lentils", "Червона сочевиця"), amount: g(200) },
    { id: "oil", name: say("Olive oil", "Оливкова олія"), amount: ml(600) }
  ]
}
