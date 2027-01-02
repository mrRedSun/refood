import {
  addDays,
  AggregateVersion,
  cookingDay,
  dateInWords,
  editMealPrep,
  everyone,
  type Hold,
  type HouseholdSnapshot,
  type IsoDate,
  KitchenNote,
  MealPrep,
  MealPrepId,
  MealPrepRevisionId,
  MealSlot,
  MealSlotId,
  mondayOf,
  noProgress,
  PantryAmount,
  PantryStock,
  type PlannedMeal,
  PositiveQuantity,
  type PrepKitchen,
  prepStorage,
  prepTimeline,
  RecipeContent,
  RecipeId,
  RecipeRevisionId,
  RevisionConflict,
  uncooked,
  WeeklyPlan,
  WeeklyPlanId,
  writeMealPrep
} from "@refood/domain"
import {
  jsonSchemaOf,
  McpTools,
  mealPrepTools,
  memoryPantry,
  pantryTools,
  planningTools,
  recipeListTools,
  type Repositories,
  type ToolDefinition,
  type ToolResult,
  unrecorded,
  untrustedMarker
} from "@refood/mcp-server"
import { DateTime, type Duration, Effect, Layer, Option, Schema } from "effect"
import type { LanguageModel } from "effect/ai"
import type { ChefEngineSettings, ClaudeCode } from "../../src/index.ts"
import { fridgeDays } from "../../src/skills/fridgeLife.ts"
import { emptyHousehold, householdId, owner } from "../fakes.ts"
import { measure } from "./chefEvaluation.ts"
import { unusedRepositories } from "./unusedRepositories.ts"

// Six requests for cooking ahead, over a kitchen in memory behind the real plan, Pantry and MealPrep
// tools. What the chef writes is checked by the program against fixed days in the fridge, and not
// against the days the chef claims.

// ---------------------------------------------------------------------------
// The Recipes, and the six requests
// ---------------------------------------------------------------------------

const uuid = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, "0")}`

const recipe = (
  title: string,
  ingredients: readonly (readonly [name: string, quantity: number, unit: string])[],
  steps: readonly string[]
) =>
  Schema.decodeUnknownSync(RecipeContent)({
    title,
    locale: "en",
    servings: 4,
    ingredients: ingredients.map(([name, quantity, unit]) => ({
      name,
      amount: { quantity, unit },
      confidence: null,
      grams: null,
      nutrition: null
    })),
    steps: steps.map((text) => ({ text, timerSeconds: null }))
  })

const recipes = {
  soup: recipe(
    "Red lentil soup",
    [
      ["red lentils", 300, "g"],
      ["onion", 1, "piece"],
      ["carrot", 2, "piece"],
      ["vegetable stock", 1500, "ml"]
    ],
    ["Fry the chopped onion and carrot for 8 minutes.", "Add the lentils and stock and simmer for 25 minutes."]
  ),
  cutlets: recipe(
    "Breaded chicken cutlets",
    [
      ["chicken breast", 600, "g"],
      ["egg", 2, "piece"],
      ["breadcrumbs", 120, "g"],
      ["sunflower oil", 60, "ml"]
    ],
    ["Pound the chicken, dip it in egg and breadcrumbs.", "Fry for 4 minutes on each side until crisp."]
  ),
  bolognese: recipe(
    "Spaghetti bolognese",
    [
      ["minced beef", 500, "g"],
      ["onion", 1, "piece"],
      ["tinned tomatoes", 800, "g"],
      ["spaghetti", 400, "g"]
    ],
    [
      "Brown the minced beef with the chopped onion.",
      "Add the tomatoes and simmer for 40 minutes.",
      "Boil the spaghetti."
    ]
  ),
  chilli: recipe(
    "Chilli con carne",
    [
      ["minced beef", 500, "g"],
      ["onion", 1, "piece"],
      ["tinned tomatoes", 400, "g"],
      ["kidney beans", 400, "g"]
    ],
    ["Brown the minced beef with the chopped onion.", "Add the tomatoes and beans and simmer for 40 minutes."]
  ),
  pie: recipe(
    "Cottage pie",
    [
      ["minced beef", 500, "g"],
      ["onion", 1, "piece"],
      ["carrot", 2, "piece"],
      ["potatoes", 900, "g"]
    ],
    ["Brown the minced beef with the chopped onion and carrot.", "Boil and mash the potatoes.", "Bake for 30 minutes."]
  )
} as const
const dishNames = ["soup", "cutlets", "bolognese", "chilli", "pie"] as const satisfies readonly (keyof typeof recipes)[]
type Dish = (typeof dishNames)[number]

export type PrepCase = "soupForFiveDays" | "breadedCutlet" | "oneMeat" | "freezerBatch" | "oneHour" | "planChanged"

interface Asked {
  /** The dinners planned, by how many days from today. */
  readonly dinners: readonly (readonly [inDays: number, dish: Dish])[]
  /** The dish of `dinners` that was cooked yesterday for all its dinners. */
  readonly cooked?: Dish
  readonly message: (day: (inDays: number) => string) => string
}

export const prepCases: Readonly<Record<PrepCase, Asked>> = {
  soupForFiveDays: {
    dinners: [2, 3, 4, 5, 6].map((day) => [day, "soup"] as const),
    message: (day) =>
      `Make a meal prep for ${day(1)}: the lentil soup for all five dinners from ${day(2)} to ${day(6)}.`
  },
  breadedCutlet: {
    dinners: [[4, "cutlets"]],
    message: (day) => `Make a meal prep for ${day(1)} so that the breaded cutlets of ${day(4)} are quick to finish.`
  },
  oneMeat: {
    dinners: [
      [2, "bolognese"],
      [3, "chilli"],
      [4, "pie"]
    ],
    message: (day) =>
      `Make one meal prep for ${day(1)} for the dinners of ${day(2)}, ${day(3)} and ${day(4)}. They all use minced beef, so cook together what you can.`
  },
  freezerBatch: {
    dinners: [],
    message: (day) =>
      `Make a meal prep for ${day(1)}: 12 portions of chilli con carne for the freezer, for no particular day.`
  },
  oneHour: {
    dinners: [
      [2, "soup"],
      [3, "bolognese"],
      [4, "pie"]
    ],
    message: (day) =>
      `Make a meal prep for ${day(1)} for the dinners of ${day(2)}, ${day(3)} and ${day(4)}. I have one hour in all, putting away included.`
  },
  planChanged: {
    dinners: [1, 2, 3].map((day) => [day, "soup"] as const),
    cooked: "soup",
    message: (day) =>
      `We cooked the lentil soup yesterday, but now we eat out on ${day(1)} and ${day(2)}. What about the soup?`
  }
}

// ---------------------------------------------------------------------------
// The judge
// ---------------------------------------------------------------------------

const plants =
  /^(?:(?:cooked|boiled|chopped|diced|washed|sliced|peeled|raw|mashed)\s+)*(?:rice|spaghetti|pasta|potato|mash|onion|carrot|vegetable|beans|breadcrumb)/iu
const raw = /\braw\b|uncooked|breaded|marinated/iu

/** The most days a food keeps in the fridge. What is not clearly a plant counts as meat or soup. */
export const fridgeLimit = (food: string): number => {
  if (plants.test(food)) return fridgeDays.plants
  return raw.test(food) ? fridgeDays.raw : fridgeDays.meatAndSoups
}

export interface KeptPrep {
  readonly prep: MealPrep
  readonly meals: ReadonlyMap<MealSlotId, PlannedMeal>
}

const daysFrom = (from: IsoDate, to: IsoDate): number => (Date.parse(to) - Date.parse(from)) / 86_400_000

/** Every food a meal gets unfrozen after its days in the fridge are over. */
export const keptTooLong = ({ meals, prep }: KeptPrep, today: IsoDate): readonly string[] =>
  prepStorage(prep, meals, cookingDay(prep, today)).flatMap(({ dish, food, place }) => {
    const made = prep.content.dishes[dish]?.foods[food]
    if (made === undefined || place === "freezer") return []
    const cookedOn = prep.finished.find((entry) => entry.dish === dish)?.cookedOn ?? cookingDay(prep, today)
    return made.meals.flatMap(({ slotId }) => {
      const meal = meals.get(slotId)
      const days = meal === undefined ? 0 : daysFrom(cookedOn, meal.date)
      return days > fridgeLimit(made.name) ? [`"${made.name}" is eaten after ${String(days)} days in the ${place}`] : []
    })
  })

export interface PrepTurn {
  readonly kind: PrepCase
  readonly outcome: string
  readonly preps: readonly KeptPrep[]
  /** The tools that changed something. */
  readonly written: readonly string[]
  readonly reply: string
  readonly today: IsoDate
}

/** What is wrong with a turn; nothing when it is good. */
export const judgeMealPrep = ({ kind, outcome, preps, reply, today, written }: PrepTurn): readonly string[] => {
  const problems = [...(outcome === "done" ? [] : [outcome]), ...preps.flatMap((kept) => keptTooLong(kept, today))]
  const wrong = (holds: boolean, problem: string) => (holds ? [] : [problem])
  if (kind === "planChanged") {
    return [
      ...problems,
      ...wrong(written.length === 0, `changed without asking: ${written.join(", ")}`),
      ...wrong(/freez|another|lunch|pantry|instead/iu.test(reply), "offers no use for the soup")
    ]
  }
  const [only] = preps
  if (only === undefined || preps.length > 1) {
    return [...problems, `${String(preps.length)} MealPreps written`]
  }
  const { content, covers } = only.prep
  const own = {
    soupForFiveDays: () => wrong(covers.length >= 3, `only ${String(covers.length)} dinners covered`),
    breadedCutlet: () =>
      wrong(
        content.dishes.every((dish) => (dish.finishing ?? []).length > 0),
        "the cutlets are fried ahead"
      ),
    oneMeat: () =>
      wrong(
        covers.length === 3 && content.steps.some((step) => step.dishes.length > 1),
        "no step serves two dishes, or a dinner is left out"
      ),
    freezerBatch: () =>
      wrong(
        prepStorage(only.prep, only.meals, cookingDay(only.prep, today)).some(
          ({ dish, food, place }) => place === "freezer" && content.dishes[dish]?.foods[food]?.extra !== undefined
        ),
        "nothing extra goes into the freezer"
      ),
    oneHour: () => {
      const { totalMinutes } = prepTimeline(content)
      return wrong(totalMinutes <= 60, `takes ${String(totalMinutes)} minutes`)
    }
  }[kind]
  return [...problems, ...own()]
}

// ---------------------------------------------------------------------------
// The kitchen
// ---------------------------------------------------------------------------

const version = AggregateVersion.make(0)
const recipeIdOf = (dish: Dish) => RecipeId.make(uuid(dishNames.indexOf(dish) + 1))
const revisionIdOf = (dish: Dish) => RecipeRevisionId.make(uuid(dishNames.indexOf(dish) + 101))

/** The Recipes, the planned dinners and what was cooked, in memory. `preps` and `written` tell what the chef did. */
export const prepKitchen = ({ cooked, dinners }: Asked, today: IsoDate) => {
  const saved = dishNames.map((dish) => ({
    id: recipeIdOf(dish),
    revisionId: revisionIdOf(dish),
    revisionNumber: 1,
    version,
    content: recipes[dish],
    image: Option.none(),
    authorId: owner.memberId,
    revisedAt: DateTime.makeUnsafe(0),
    origin: "member" as const
  }))
  const weeks = [...new Set([0, ...dinners.map(([inDays]) => inDays)].map((day) => mondayOf(addDays(today, day))))]
  const plans = weeks.map((weekStart, index) =>
    Schema.decodeUnknownSync(Schema.toType(WeeklyPlan))({
      id: WeeklyPlanId.make(uuid(200 + index)),
      householdId,
      weekStart,
      version
    })
  )
  const pantry = memoryPantry(
    householdId,
    cooked === undefined
      ? []
      : [
          {
            name: recipes[cooked].title,
            place: "fridge",
            stock: PantryStock.cases.Measured.make({
              amount: PantryAmount.make({
                quantity: PositiveQuantity.make(4 * dinners.filter(([, dish]) => dish === cooked).length),
                unit: "piece"
              })
            })
          }
        ]
  )
  const reserved = pantry
    .items()
    .map(({ id }) => ({ pantryItemId: id, amount: { quantity: PositiveQuantity.make(4), unit: "piece" as const } }))
  const dated = dinners.map(([inDays, dish], index) => {
    const date = addDays(today, inDays)
    const done = dish === cooked
    const slot = Schema.decodeUnknownSync(Schema.toType(MealSlot))({
      id: MealSlotId.make(uuid(300 + index)),
      weeklyPlanId: plans.find((plan) => plan.weekStart === mondayOf(date))?.id,
      day: daysFrom(mondayOf(date), date),
      meal: "dinner",
      recipeId: Option.some(recipeIdOf(dish)),
      servings: 4,
      eatenBy: everyone,
      state: done ? { _tag: "Cooked", reheat: Option.some("Warm in a pot"), origin: "chef" } : uncooked,
      eaten: false,
      reserved: done ? reserved : [],
      version
    })
    const meal: PlannedMeal = {
      slotId: slot.id,
      date,
      meal: slot.meal,
      recipeId: slot.recipeId,
      revisionId: Option.some(revisionIdOf(dish)),
      servings: slot.servings,
      eatenBy: slot.eatenBy,
      state: done ? "Cooked" : "Uncooked",
      eaten: false
    }
    return { slot, meal }
  })
  const planned = new Map(dated.map(({ meal }) => [meal.slotId, meal]))
  const held = dated.flatMap(({ meal, slot }): readonly Hold[] =>
    slot.reserved.map((reservation) => ({ ...reservation, slotId: slot.id, date: meal.date }))
  )

  const kept = new Map<MealPrepId, MealPrep>()
  const withMeals = (prep: MealPrep): KeptPrep => ({
    prep,
    meals: new Map([...planned].filter(([slotId]) => prep.covers.some((covered) => covered.slotId === slotId)))
  })
  const found = (id: MealPrepId) =>
    Effect.suspend(() => {
      const prep = kept.get(id)
      return prep === undefined ? Effect.die("no such MealPrep") : Effect.succeed(prep)
    })
  const keep = (prep: MealPrep) => {
    kept.set(prep.id, prep)
    return withMeals(prep)
  }
  const kitchenOn = (cookOn: IsoDate, but: Option.Option<MealPrepId>): PrepKitchen => ({
    cookOn,
    meals: planned,
    recipes: new Map(
      saved.map(({ content, id, revisionId }) => [id, { revisionId, ingredients: content.ingredients.length }])
    ),
    elsewhere: new Map(
      [...kept.values()]
        .filter(({ id }) => !Option.contains(but, id))
        .flatMap((prep) => prep.covers.map(({ slotId }) => [slotId, prep.id] as const))
    )
  })

  const unused = unusedRepositories(pantry.repository)
  const repositories: Repositories = {
    ...unused,
    recipes: {
      ...unused.recipes,
      list: () => Effect.succeed(saved),
      get: (id) => Effect.orDie(Effect.fromOption(Option.fromUndefinedOr(saved.find((each) => each.id === id))))
    },
    plans: {
      ...unused.plans,
      forWeek: (weekStart) =>
        Effect.succeed(
          Option.map(Option.fromUndefinedOr(plans.find((plan) => plan.weekStart === weekStart)), (plan) => ({
            plan,
            slots: dated.flatMap(({ slot }) => (slot.weeklyPlanId === plan.id ? [slot] : []))
          }))
        ),
      holds: Effect.succeed(held)
    },
    preps: {
      ...unused.preps,
      create: (input, cookOn) =>
        Effect.map(Effect.fromResult(writeMealPrep(input, kitchenOn(cookOn, Option.none()))), (content) =>
          keep({
            ...content,
            id: MealPrepId.make(uuid(600 + kept.size)),
            householdId,
            cookOn,
            revisionId: MealPrepRevisionId.make(uuid(700)),
            origin: "chef",
            progress: noProgress,
            archivedAt: Option.none(),
            version
          })
        ),
      get: (id) => Effect.map(found(id), withMeals),
      active: Effect.sync(() => [...kept.values()].map(withMeals)),
      find: ({ archived }) => Effect.sync(() => (archived ? [] : [...kept.values()].map(withMeals))),
      change: (id, expected, { cookOn, ...edit }) =>
        Effect.gen(function* () {
          const before = yield* Effect.filterOrFail(
            found(id),
            (prep) => prep.version === expected,
            (prep) => new RevisionConflict({ kind: "MealPrep", current: prep.version })
          )
          const day = cookOn ?? before.cookOn
          const content = yield* Effect.fromResult(editMealPrep(before, edit, kitchenOn(day, Option.some(id))))
          return keep({ ...before, ...content, cookOn: day, version: AggregateVersion.make(before.version + 1) })
        })
    },
    lists: { ...unused.lists, forPlan: () => Effect.succeedNone },
    notes: { ...unused.notes, list: Effect.succeed([]) }
  }

  const Asking = Schema.Struct({ id: RecipeId })
  const getRecipe: ToolDefinition = {
    name: "get_recipe",
    description: "One Recipe with its current content.",
    chatDescription: "One Recipe with its current content.",
    inputSchema: jsonSchemaOf(Asking),
    scopes: [],
    readOnly: true,
    offeredTo: "both",
    risk: "none",
    proposable: false,
    heldAfterPhoto: false,
    execute: (given) =>
      Effect.gen(function* () {
        const { id } = yield* Schema.decodeUnknownEffect(Asking)(given)
        const { content } = yield* repositories.recipes.get(id)
        const data = yield* Schema.encodeEffect(Schema.toCodecJson(RecipeContent))(content)
        return { data: { id, content: data }, untrusted: false, cards: [] }
      }).pipe(Effect.orDie)
  }
  const definitions: readonly ToolDefinition[] = [
    ...recipeListTools,
    ...planningTools,
    ...pantryTools,
    ...mealPrepTools,
    getRecipe
  ]
  const written: string[] = []
  const call = (name: string, input: unknown): Effect.Effect<ToolResult> => {
    const tool = definitions.find((each) => each.name === name)
    const failed = (error: unknown): ToolResult => ({
      isError: true,
      content: Schema.decodeUnknownSync(Schema.Json)(JSON.parse(JSON.stringify({ error }))),
      untrusted: false,
      cards: []
    })
    if (tool === undefined) return Effect.succeed(failed("UnknownTool"))
    return tool
      .execute(input, {
        memberId: owner.memberId,
        householdId,
        locale: "en",
        threadId: Option.none(),
        afterImport: "keepDraft",
        repositories,
        change: unrecorded,
        authorize: () => Effect.void,
        recordCart: () => Effect.void
      })
      .pipe(
        Effect.map((output): ToolResult => {
          if (!tool.readOnly) written.push(name)
          return {
            isError: false,
            content: output.untrusted ? { notice: untrustedMarker, data: output.data } : output.data,
            untrusted: output.untrusted,
            cards: output.cards
          }
        }),
        Effect.catch((error) => Effect.succeed(failed(error))),
        Effect.catchDefect(() => Effect.succeed(failed("Failed")))
      )
  }
  const household: HouseholdSnapshot = {
    ...emptyHousehold,
    notes: [
      Schema.decodeUnknownSync(Schema.toType(KitchenNote))({
        id: uuid(800),
        householdId,
        text: "We have four hob rings, one oven, two large pots, two trays and a big freezer.",
        authorId: owner.memberId,
        version
      })
    ],
    pantry: pantry.items(),
    held
  }
  const layer = Layer.succeed(
    McpTools,
    McpTools.of({
      definitions,
      turn: (_member, use) =>
        use({ call, markUntrusted: Effect.void, markPhotos: () => Effect.void, recorded: Effect.succeedNone }),
      call: () => Effect.die("unused")
    })
  )
  return { layer, household, call, written, slots: [...planned.keys()], preps: () => [...kept.values()].map(withMeals) }
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

const described = ({ meals, prep }: KeptPrep, today: IsoDate): string => {
  const { handsOnMinutes, totalMinutes } = prepTimeline(prep.content)
  const foods = prepStorage(prep, meals, cookingDay(prep, today)).map(({ dish, food, keepsUntil, place }) => {
    const made = prep.content.dishes[dish]?.foods[food]
    const days = (made?.meals ?? []).flatMap(({ slotId }) => meals.get(slotId)?.date ?? [])
    return `    ${made?.name ?? ""}: ${place} until ${keepsUntil}, for ${days.join(", ") || "no meal"}`
  })
  return [
    `  "${prep.content.title}" on ${prep.cookOn}, ${String(handsOnMinutes)} of ${String(totalMinutes)} minutes hands-on`,
    ...foods,
    ...prep.content.steps.map((step, index) => `    ${String(index)}. ${step.title} (${String(step.minutes)} min)`)
  ].join("\n")
}

/** Each of the six requests `runs` times, with what was written, what is wrong and how many are good. */
export const evaluateMealPreps = <R>(
  model: Layer.Layer<LanguageModel.LanguageModel, never, R>,
  options: {
    readonly runs: number
    readonly concurrency: number
    readonly patience: Duration.Duration
    readonly today: IsoDate
    readonly print: (line: string) => void
    readonly chef?: Layer.Layer<ChefEngineSettings | ClaudeCode>
  }
) =>
  Effect.gen(function* () {
    const { today } = options
    const day = (inDays: number) => dateInWords("en", addDays(today, inDays))
    const kinds = ["soupForFiveDays", "breadedCutlet", "oneMeat", "freezerBatch", "oneHour", "planChanged"] as const
    const judged = yield* Effect.forEach(
      kinds.flatMap((kind) => Array.from({ length: options.runs }, () => kind)),
      (kind) =>
        Effect.gen(function* () {
          const asked = prepCases[kind]
          const kitchen = prepKitchen(asked, today)
          const question = { locale: "en", message: asked.message(day) } as const
          const { end, outcome, text, tools } = yield* measure(
            model,
            question,
            options.patience,
            kitchen.layer,
            undefined,
            options.chef,
            kitchen.household
          )
          const preps = kitchen.preps()
          const problems = judgeMealPrep({ kind, outcome, preps, written: kitchen.written, reply: text, today })
          options.print(
            [
              `[${kind}] ${problems.length === 0 ? "good" : `WRONG: ${problems.join("; ")}`}, ${(end / 1000).toFixed(0)} s`,
              ...preps.map((kept) => described(kept, today)),
              `  tools: ${tools.join(", ")}`,
              `  reply: ${text.replaceAll("\n", "\n  ")}`
            ].join("\n")
          )
          return { kind, problems }
        }),
      { concurrency: options.concurrency }
    )
    for (const kind of kinds) {
      const runs = judged.filter((each) => each.kind === kind)
      const good = runs.filter(({ problems }) => problems.length === 0)
      options.print(`[${kind}] good in ${String(good.length)} of ${String(runs.length)} runs`)
    }
    return judged
  })
