import {
  AggregateVersion,
  addDays,
  type AgentEvent,
  IsoDate,
  everyone,
  uncooked,
  MealSlot,
  MealSlotId,
  mondayOf,
  RecipeContent,
  RecipeId,
  RecipeRevisionId,
  todayAt,
  ToolCard,
  WeeklyPlan,
  WeeklyPlanId
} from "@refood/domain"
import {
  jsonSchemaOf,
  McpTools,
  memoryPantry,
  planningTools,
  recipeListTools,
  type Repositories,
  silpoToolsWith,
  type ToolDefinition,
  type ToolResult,
  unrecorded
} from "@refood/mcp-server"
import { Clock, DateTime, Duration, Effect, Layer, Logger, Option, References, Schema, Stream } from "effect"
import { readdirSync, readFileSync } from "node:fs"
import {
  AgentRuntime,
  ChefEngineSettings,
  ClaudeCode,
  type ClaudeEffort,
  type ClaudeSettings
} from "../../src/index.ts"
import { fakeThreads, householdId, owner, says, scriptedModel, threadId, world } from "../fakes.ts"
import { request } from "./cartEvaluation.ts"
import { madeUpShop, productId, toolSurface, weekOfIngredients } from "./madeUpSilpo.ts"
import { unusedRepositories } from "./unusedRepositories.ts"

// Three things a Member asks of the chef, over made-up data, on a live Claude.

// ---------------------------------------------------------------------------
// Memory, of this process and of every process it started
// ---------------------------------------------------------------------------

const field = (text: string, name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "mu").exec(text)?.[1] ?? 0)

const processes = () =>
  readdirSync("/proc")
    .filter((name) => /^\d+$/u.test(name))
    .flatMap((pid) => {
      try {
        const status = readFileSync(`/proc/${pid}/status`, "utf8")
        return [{ pid, parent: String(field(status, "PPid")), threads: field(status, "Threads") }]
      } catch {
        // The process ended between the listing and the reading.
        return []
      }
    })

/** Proportional set size, which counts a page that processes share once between them, as a container does. */
const memoryKb = (pid: string): number => {
  try {
    return field(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"), "Pss")
  } catch {
    return 0
  }
}

type Process = ReturnType<typeof processes>[number]

const descendants = (all: readonly Process[], root: string): readonly Process[] =>
  all.filter((each) => each.parent === root).flatMap((child) => [child, ...descendants(all, child.pid)])

/** The highest the memory and the thread count of the Claude processes got. */
const watchMemory = () => {
  const peak = { claudeMb: 0, claudeThreads: 0, serverMb: 0 }
  const self = String(process.pid)
  const timer = setInterval(() => {
    const children = descendants(processes(), self)
    peak.claudeMb = Math.max(
      peak.claudeMb,
      Math.round(children.reduce((sum, each) => sum + memoryKb(each.pid), 0) / 1024)
    )
    peak.claudeThreads = Math.max(
      peak.claudeThreads,
      children.reduce((sum, each) => sum + each.threads, 0)
    )
    peak.serverMb = Math.max(peak.serverMb, Math.round(memoryKb(self) / 1024))
  }, 100)
  return {
    peak,
    stop: () => {
      clearInterval(timer)
    }
  }
}

// ---------------------------------------------------------------------------
// One turn
// ---------------------------------------------------------------------------

const Ended = Schema.Tuple([Schema.Literal("A model call ends"), Schema.Struct({ tokens: Schema.Number })])
const GaveUp = Schema.Tuple([Schema.Literal("Claude could not answer"), Schema.Struct({ cause: Schema.String })])

const ask = (chef: Layer.Layer<ChefEngineSettings | ClaudeCode>, mcp: Layer.Layer<McpTools>, message: string) =>
  Effect.gen(function* () {
    let calls = 0
    let tokens = 0
    let firstText = Option.none<number>()
    let reply = ""
    let outcome = "gave up after 300 s"
    let fellBack = Option.none<string>()
    const tools: string[] = []
    const logger = Logger.make(({ message: logged }) => {
      const ended = Schema.decodeUnknownOption(Ended)(logged)
      if (Option.isSome(ended)) {
        calls += 1
        tokens += ended.value[1].tokens
      }
      fellBack = Option.orElse(
        Option.map(Schema.decodeUnknownOption(GaveUp)(logged), ([, why]) => why.cause),
        () => fellBack
      )
    })
    const { layer } = world({ model: scriptedModel(says("[the other engine]")), chef, mcp, threads: fakeThreads() })
    const started = yield* Clock.currentTimeMillis
    const seconds = Effect.map(Clock.currentTimeMillis, (now) => (now - started) / 1000)
    const heard = (event: AgentEvent) =>
      Effect.map(seconds, (at) => {
        if (event._tag === "TextDelta") {
          reply += event.text
          firstText = Option.orElse(firstText, () => Option.some(at))
        } else if (event._tag === "ToolFinished") {
          tools.push(`${event.tool}:${event.outcome}`)
        } else if (event._tag === "Done") {
          outcome = "done"
        } else if (event._tag === "Failed") {
          outcome = `failed: ${event.reason}`
        }
      })
    const memory = watchMemory()
    yield* Effect.flatMap(AgentRuntime, (runtime) =>
      Stream.runForEach(runtime.run({ viewer: owner, threadId, message, locale: "uk" }), heard)
    ).pipe(
      Effect.provide(layer),
      Effect.timeoutOption(Duration.seconds(300)),
      Effect.provide(Logger.layer([logger])),
      Effect.provideService(References.MinimumLogLevel, "Debug"),
      Effect.ensuring(Effect.sync(memory.stop))
    )
    return {
      outcome: Option.match(fellBack, { onNone: () => outcome, onSome: (why) => `fell back (${why})` }),
      seconds: yield* seconds,
      firstText,
      calls,
      tokens,
      tools,
      reply,
      memory: memory.peak
    }
  })

type Turn = Effect.Success<ReturnType<typeof ask>>

const measured = (turn: Turn): string =>
  `${turn.outcome} in ${turn.seconds.toFixed(0)} s (first text after ${Option.match(turn.firstText, { onNone: () => "-", onSome: (at) => at.toFixed(1) })} s), ${String(turn.calls)} model calls, ${String(turn.tools.length)} tool calls, ${String(turn.tokens)} tokens; Claude peak ${String(turn.memory.claudeMb)} MB in ${String(turn.memory.claudeThreads)} threads, server ${String(turn.memory.serverMb)} MB`

const detail = (turn: Turn): string =>
  `  tools: ${turn.tools.join(", ")}\n  reply: ${turn.reply.replaceAll("\n", " ").slice(0, 500)}`

// ---------------------------------------------------------------------------
// The cart
// ---------------------------------------------------------------------------

/** What a product's pack holds, in grams or millilitres, and what an amount on the list asks for. */
const grams = (text: string): Option.Option<number> => {
  const found = /([\d,.]+)\s*(кг|г|мл|л)(?!\p{L})/u.exec(text)
  const number = Number(found?.[1]?.replace(",", "."))
  return found === null ? Option.none() : Option.some(found[2] === "кг" || found[2] === "л" ? number * 1000 : number)
}

const packs = ["400г", "900г", "500г", "1кг", "200г", "350г", "450г", "800г", "300г", "250г"]

/** Which foods are in the cart, and which in an amount that covers the list without a spare pack. */
const judgeCart = (cart: ReadonlyMap<string, number>) => {
  const judged = weekOfIngredients.map(([food, wanted], index) => {
    const bought = packs.flatMap((pack, variant) => {
      const count = cart.get(productId(index, variant))
      return count === undefined ? [] : [{ count, size: Option.getOrElse(grams(pack), () => 0) }]
    })
    const total = bought.reduce((sum, each) => sum + each.count * each.size, 0)
    const right = Option.match(grams(wanted), {
      // Pieces and loaves have no size in this shop, so any of them counts.
      onNone: () => bought.length > 0,
      onSome: (need) => total >= need && total < need + Math.max(0, ...bought.map((each) => each.size))
    })
    return { food, present: bought.length > 0, right }
  })
  return {
    missing: judged.filter((each) => !each.present).map((each) => each.food),
    wrong: judged.filter((each) => each.present && !each.right).map((each) => each.food)
  }
}

const cart = (chef: Layer.Layer<ChefEngineSettings | ClaudeCode>) =>
  Effect.gen(function* () {
    const shop = madeUpShop(Duration.millis(700))
    const mcp = Layer.unwrap(Effect.map(silpoToolsWith(shop.withSession), toolSurface))
    const turn = yield* ask(chef, mcp, request)
    const { missing, wrong } = judgeCart(shop.cart)
    return {
      turn,
      verdict: `${String(shop.cart.size)} products; ${String(missing.length)} of ${String(weekOfIngredients.length)} foods missing${missing.length > 0 ? ` (${missing.join(", ")})` : ""}, ${String(wrong.length)} in a wrong amount${wrong.length > 0 ? ` (${wrong.join(", ")})` : ""}`
    }
  })

// ---------------------------------------------------------------------------
// A changed recipe, and a planned week
// ---------------------------------------------------------------------------

const uuid = (n: number) => `00000000-0000-4000-b000-${String(n).padStart(12, "0")}`

/** An ingredient as a Member typed it: no confidence, grams or nutrition is stored for it. */
const ingredient = (name: string, amount: { readonly quantity: number; readonly unit: string }) => ({
  name,
  amount,
  confidence: null,
  grams: null,
  nutrition: null
})

const borshch = Schema.decodeUnknownSync(RecipeContent)({
  title: "Борщ з яловичиною",
  locale: "uk",
  servings: 4,
  ingredients: [
    ingredient("яловичина", { quantity: 500, unit: "g" }),
    ingredient("буряк", { quantity: 300, unit: "g" }),
    ingredient("капуста", { quantity: 300, unit: "g" }),
    ingredient("картопля", { quantity: 400, unit: "g" }),
    ingredient("вода", { quantity: 2000, unit: "ml" })
  ],
  steps: [
    { title: "Бульйон", text: "Варити яловичину на малому вогні 90 хвилин.", timerSeconds: null },
    { title: "Овочі", text: "Додати нарізані буряк, капусту і картоплю та варити 30 хвилин.", timerSeconds: null }
  ]
})

const dishes = ["Борщ з яловичиною", "Гречка з грибами", "Сирники", "Запечена курка", "Сочевичний суп"]

/** A kitchen with five Recipes and an empty next week, held in memory, behind real planning tools. */
const kitchen = (today: IsoDate) => {
  const saved = dishes.map((title, index) => ({
    id: RecipeId.make(uuid(index + 1)),
    revisionId: RecipeRevisionId.make(uuid(index + 101)),
    revisionNumber: 1,
    version: AggregateVersion.make(0),
    content:
      index === 0
        ? borshch
        : Schema.decodeUnknownSync(RecipeContent)({ title, locale: "uk", servings: 4, ingredients: [], steps: [] }),
    image: Option.none(),
    authorId: owner.memberId,
    revisedAt: DateTime.makeUnsafe(0),
    origin: "member" as const
  }))
  const revised: RecipeContent[] = []
  const plans: WeeklyPlan[] = []
  const slots: MealSlot[] = []
  const unused = unusedRepositories(memoryPantry(householdId, []).repository)
  const repositories: Repositories = {
    ...unused,
    recipes: {
      ...unused.recipes,
      list: () => Effect.succeed(saved),
      get: (id) =>
        Effect.fromOption(Option.fromUndefinedOr(saved.find((recipe) => recipe.id === id))).pipe(Effect.orDie)
    },
    plans: {
      ...unused.plans,
      forWeek: (weekStart) =>
        Effect.sync(() =>
          Option.map(Option.fromUndefinedOr(plans.find((plan) => plan.weekStart === weekStart)), (plan) => ({
            plan,
            slots: slots.filter((slot) => slot.weeklyPlanId === plan.id)
          }))
        ),
      create: (weekStart) =>
        Effect.sync(() => {
          const plan = Schema.decodeUnknownSync(Schema.toType(WeeklyPlan))({
            id: WeeklyPlanId.make(uuid(200 + plans.length)),
            householdId,
            weekStart,
            version: 0
          })
          plans.push(plan)
          return plan
        }),
      addSlot: (planId, input) =>
        Effect.sync(() => {
          const slot = Schema.decodeUnknownSync(Schema.toType(MealSlot))({
            ...input,
            eatenBy: input.eatenBy ?? everyone,
            id: MealSlotId.make(uuid(400 + slots.length)),
            state: uncooked,
            eaten: false,
            reserved: [],
            weeklyPlanId: planId,
            version: 0
          })
          slots.push(slot)
          return slot
        })
    },
    lists: { ...unused.lists, forPlan: () => Effect.succeedNone },
    notes: { ...unused.notes, list: Effect.succeed([]) }
  }

  const tool = (
    name: string,
    readOnly: boolean,
    description: string,
    input: Schema.Constraint,
    run: (input: unknown) => Effect.Effect<Schema.Json>
  ): ToolDefinition => ({
    name,
    description,
    chatDescription: description,
    inputSchema: jsonSchemaOf(input),
    scopes: [],
    readOnly,
    offeredTo: "both",
    risk: "none",
    proposable: false,
    heldAfterPhoto: false,
    execute: (given) =>
      Effect.map(run(given), (data) => ({
        data,
        untrusted: false,
        cards: [] satisfies readonly ToolCard[]
      }))
  })
  const json = (value: unknown) =>
    Schema.decodeUnknownEffect(Schema.Json)(JSON.parse(JSON.stringify(value))).pipe(Effect.orDie)
  const definitions: readonly ToolDefinition[] = [
    ...recipeListTools,
    ...planningTools,
    tool(
      "get_recipe",
      true,
      "One Recipe with its current content, revision id and version.",
      Schema.Struct({ id: RecipeId }),
      (given) => {
        const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: RecipeId }))(given)
        const recipe = saved.find((each) => each.id === id)
        return json(
          recipe === undefined
            ? { error: "NotFound" }
            : { id, revisionId: recipe.revisionId, content: Schema.encodeSync(RecipeContent)(recipe.content) }
        )
      }
    ),
    tool(
      "update_recipe",
      false,
      "Appends a revision. basedOn is the revisionId you read.",
      Schema.Struct({ id: RecipeId, basedOn: RecipeRevisionId, content: RecipeContent }),
      (given) => {
        const decoded = Schema.decodeUnknownOption(
          Schema.Struct({ id: RecipeId, basedOn: RecipeRevisionId, content: RecipeContent })
        )(given)
        if (Option.isNone(decoded)) {
          return Effect.die("the new content does not decode")
        }
        revised.push(decoded.value.content)
        return json({ id: decoded.value.id, revisionId: uuid(900) })
      }
    )
  ]

  let checkpoint = false
  const call = (name: string, input: unknown): Effect.Effect<ToolResult> => {
    const found = definitions.find((each) => each.name === name)
    const failed = (error: string): ToolResult => ({ isError: true, content: { error }, untrusted: false, cards: [] })
    if (found === undefined) return Effect.succeed(failed("UnknownTool"))
    checkpoint ||= !found.readOnly
    return found
      .execute(input, {
        memberId: owner.memberId,
        householdId,
        locale: "uk",
        threadId: Option.none(),
        afterImport: "keepDraft",
        repositories,
        change: unrecorded,
        authorize: () => Effect.void,
        recordCart: () => Effect.void
      })
      .pipe(
        Effect.map((output) => ({ isError: false, content: output.data, untrusted: false, cards: output.cards })),
        Effect.catch((error) => Effect.succeed(failed(error._tag))),
        Effect.catchDefect(() => Effect.succeed(failed("Failed")))
      )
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
  const nextWeek = addDays(mondayOf(today), 7)
  return {
    layer,
    revised,
    plannedDays: () => {
      const plan = plans.find((each) => each.weekStart === nextWeek)
      return new Set(
        slots.filter((slot) => slot.weeklyPlanId === plan?.id && slot.meal === "dinner").map((slot) => slot.day)
      )
    }
  }
}

const change = (chef: Layer.Layer<ChefEngineSettings | ClaudeCode>) =>
  Effect.gen(function* () {
    const home = kitchen(todayAt(yield* DateTime.now))
    const turn = yield* ask(
      chef,
      home.layer,
      "У моєму рецепті борщу заміни яловичину на печериці та перерахуй на 6 порцій. Збережи зміни."
    )
    const next = home.revised.at(-1)
    const right =
      next?.servings === 6 &&
      next.ingredients.some((each) => /печериц|гриб/iu.test(each.name)) &&
      !next.ingredients.some((each) => /ялович/iu.test(each.name)) &&
      !next.steps.some((step) => /ялович/iu.test(step.text))
    return {
      turn,
      verdict: right
        ? "saved right: 6 servings, mushrooms in, beef out"
        : `WRONG: ${next === undefined ? "nothing saved" : JSON.stringify({ servings: next.servings, ingredients: next.ingredients.map((each) => each.name) })}`
    }
  })

const week = (chef: Layer.Layer<ChefEngineSettings | ClaudeCode>) =>
  Effect.gen(function* () {
    const home = kitchen(todayAt(yield* DateTime.now))
    const turn = yield* ask(
      chef,
      home.layer,
      "Сплануй вечері на кожен день наступного тижня з моїх збережених рецептів."
    )
    return { turn, verdict: `${String(home.plannedDays().size)} of 7 dinners on next week's plan` }
  })

// ---------------------------------------------------------------------------

export const evaluateEfforts = (
  settings: ClaudeSettings,
  efforts: readonly ClaudeEffort[],
  atOnce: number,
  print: (line: string) => void
) =>
  Effect.gen(function* () {
    const chefAt = (effort: ClaudeEffort) =>
      Layer.merge(Layer.succeed(ChefEngineSettings, { ...settings, effort }), ClaudeCode.layer)
    for (const effort of efforts) {
      print(`\n## ${settings.model}, effort ${effort}`)
      for (const [name, scenario] of [
        ["cart of 35", cart],
        ["changed recipe", change],
        ["planned week", week]
      ] as const) {
        const { turn, verdict } = yield* scenario(chefAt(effort))
        print(`${name}: ${measured(turn)}\n  ${verdict}\n${detail(turn)}`)
      }
    }
    const effort = efforts[0] ?? "medium"
    const memory = watchMemory()
    const carts = yield* Effect.all(
      Array.from({ length: atOnce }, () => cart(chefAt(effort))),
      { concurrency: atOnce }
    )
    memory.stop()
    print(
      `\n## ${String(atOnce)} carts at once, effort ${effort}\nClaude processes peak ${String(memory.peak.claudeMb)} MB in ${String(memory.peak.claudeThreads)} threads, server ${String(memory.peak.serverMb)} MB\n${carts.map(({ turn, verdict }) => `  ${measured(turn)}\n  ${verdict}`).join("\n")}`
    )
  })
