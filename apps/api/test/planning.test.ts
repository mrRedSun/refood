import { assert, describe, layer } from "@effect/vitest"
import {
  AvatarRepositoryLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive,
  KnownFoodsLive,
  McpAuthRepositoryLive,
  MemberRepositoryLive,
  SessionRepository,
  SessionRepositoryLive,
  SignInAttemptRepositoryLive,
  TelegramLinkRepositoryLive
} from "@refood/db"
import {
  type Cart,
  diffCart,
  HouseholdId,
  MemberId,
  planCartUndo,
  ProductMatcher,
  ProductMatcherUnavailable,
  SilpoConnectionId,
  SilpoProductId,
  ToolCard
} from "@refood/domain"
import { HouseholdData, McpTools, PlanningAccess } from "@refood/mcp-server"
import { SilpoClient, SilpoNotConnected, type SilpoSession, SilpoToolChanged } from "@refood/silpo"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpServer } from "effect/http"
import { SqlClient } from "effect/sql"
import { randomBytes, randomUUID } from "node:crypto"
import { Faults } from "../src/health/Faults.ts"
import { Probes } from "../src/health/Probes.ts"
import { RecipeAccess } from "../src/http/RecipeHandlers.ts"
import { ApiSettings } from "../src/Settings.ts"
import { SilpoDisabled } from "../src/Silpo.ts"
import { SilpoAccounts } from "../src/SilpoAccounts.ts"
import { TranslationLimiter } from "../src/TranslationLimiter.ts"
import { hashToken } from "../src/Tokens.ts"
import { fakeFetcher } from "./support/FakeMcp.ts"
import {
  serve,
  testSettings,
  UnusedChefModel,
  UnusedPush,
  UnusedDishPhotos,
  UnusedMedia,
  UnusedOidc,
  UnusedTranslations
} from "./support/TestApp.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"
import { TestTools, UnusedChat, UnusedImports } from "./support/Unused.ts"

const connectionId = SilpoConnectionId.make(randomUUID())
const beet = SilpoProductId.make("beet-1kg")

/** One Household's cart in memory. `granted` is who may use it; `broken` mimics an unpinned tool. */
const silpo = {
  cart: new Map<SilpoProductId, number>(),
  granted: new Set<string>(),
  broken: false,
  undone: 0
}

const replaceCart = (next: Cart) => {
  silpo.cart = new Map(next)
}

const fakeProducts = [
  {
    id: SilpoProductId.make("sold-out"),
    title: "Буряк А",
    slug: "buriak-a",
    price: 20,
    displayPrice: 20,
    oldPrice: null,
    unit: "kg",
    displayRatio: "100г",
    weighted: true,
    step: 0.5,
    stock: 0,
    inStock: false,
    companyId: "00000000-0000-4000-8000-000000000001",
    branchId: "00000000-0000-4000-8000-000000000002",
    image: null,
    specialPrices: null,
    externalProductId: null
  },
  {
    id: beet,
    title: "Буряк Б",
    slug: "buriak-b",
    price: 25,
    displayPrice: 25,
    oldPrice: null,
    unit: "kg",
    displayRatio: "100г",
    weighted: true,
    step: 0.5,
    stock: 10,
    inStock: true,
    companyId: "00000000-0000-4000-8000-000000000001",
    branchId: "00000000-0000-4000-8000-000000000002",
    image: null,
    specialPrices: null,
    externalProductId: null
  }
] as const

const session: SilpoSession = {
  connectionId,
  searchProducts: () =>
    silpo.broken
      ? Effect.fail(new SilpoToolChanged({ tool: "searchProducts" }))
      : Effect.succeed({ found: fakeProducts, slotPassed: false }),
  searchProductsBatch: (queries) =>
    silpo.broken
      ? Effect.fail(new SilpoToolChanged({ tool: "searchProducts" }))
      : Effect.succeed({ found: queries.map(() => fakeProducts), slotPassed: false }),
  productDetails: () => Effect.die(new Error("Not used")),
  readCart: Effect.sync(() => silpo.cart),
  readCartLines: Effect.sync(() => Array.from(silpo.cart, ([productId, quantity]) => ({ productId, quantity }))),
  applyCartChanges: (wanted) =>
    Effect.sync(() => {
      const next = new Map([...silpo.cart, ...wanted])
      const changed = diffCart(silpo.cart, next)
      replaceCart(next)
      return { changed, notApplied: [], verified: true }
    }),
  undoCartChanges: (recorded) =>
    Effect.sync(() => {
      silpo.undone += 1
      const plan = planCartUndo(silpo.cart, recorded)
      const next = new Map(silpo.cart)
      for (const change of plan.restore) {
        if (change.to === 0) next.delete(change.productId)
        else next.set(change.productId, change.to)
      }
      replaceCart(next)
      return { restored: plan.restore, notRestored: plan.changedSince, verified: true }
    })
}

const FakeSilpo = Layer.succeed(
  SilpoClient,
  SilpoClient.of({
    startAuthorization: () => Effect.die(new Error("Not used")),
    completeAuthorization: () => Effect.die(new Error("Not used")),
    cartConnection: () => Effect.fail(new SilpoNotConnected()),
    withSession: (actor, use) =>
      silpo.granted.has(actor.householdId) ? Effect.scoped(use(session)) : Effect.fail(new SilpoNotConnected()),
    setShared: () => Effect.die(new Error("Not used")),
    disconnect: () => Effect.die(new Error("Not used")),
    reencryptTokens: () => Effect.die(new Error("Not used"))
  })
)

/** A matcher that knows the beetroot, and can be made to fail as a slow model does. */
const matcher = { down: false }
const whenUp = <A>(answer: A) =>
  Effect.suspend(() =>
    matcher.down ? Effect.fail(new ProductMatcherUnavailable({ cause: "down" })) : Effect.succeed(answer)
  )
const FakeMatcher = Layer.succeed(ProductMatcher, {
  searches: (lines) => whenUp(lines.map(() => Option.some({ queries: ["буряк"], gramsPerPiece: Option.none() }))),
  judge: (lines) => whenUp(lines.map(({ products }) => Option.some(products.map((_, index) => index))))
})

const untooled = (silpoLayer: Layer.Layer<SilpoClient>) =>
  Layer.mergeAll(
    MemberRepositoryLive,
    SessionRepositoryLive,
    SignInAttemptRepositoryLive,
    HouseholdRepositoryLive,
    InviteRepositoryLive,
    McpAuthRepositoryLive,
    TelegramLinkRepositoryLive.pipe(Layer.provide(SecureRandom.layerWebCrypto)),
    fakeFetcher(new Map()),
    RecipeAccess.layer,
    PlanningAccess.layer.pipe(Layer.provide([HouseholdRepositoryLive, KnownFoodsLive])),
    KnownFoodsLive,
    silpoLayer,
    HouseholdData.layer,
    SilpoAccounts.disabled,
    UnusedChat,
    UnusedChefModel,
    UnusedPush,
    UnusedImports,
    UnusedMedia,
    UnusedDishPhotos,
    AvatarRepositoryLive,
    UnusedOidc,
    UnusedTranslations,
    FakeMatcher,
    TranslationLimiter.layer,
    SecureRandom.layerWebCrypto,
    Layer.succeed(ApiSettings, testSettings("https://auth.test")),
    HttpServer.layerServices,
    Faults.layer,
    Layer.succeed(Probes, [])
  )

const services = (silpoLayer: Layer.Layer<SilpoClient>) => Layer.provideMerge(TestTools, untooled(silpoLayer))

/** A signed-in Member of a new Household. */
const member = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const sessions = yield* SessionRepository
  const householdId = HouseholdId.make(randomUUID())
  const memberId = MemberId.make(randomUUID())
  yield* sql`INSERT INTO households (id, name) VALUES (${householdId}, 'Household')`
  yield* sql`
    INSERT INTO members (id, household_id, oidc_subject, display_name, locale, daily_kcal_target)
    VALUES (${memberId}, ${householdId}, ${`subject-${memberId}`}, 'Olena', 'uk', 2000)
  `
  const token = randomBytes(32).toString("base64url")
  yield* sessions.create({
    tokenHash: hashToken(token),
    memberId,
    expiresAt: DateTime.makeUnsafe("2099-01-01T00:00:00Z")
  })
  return { householdId, memberId, session: token }
})

const Slot = Schema.Struct({ id: Schema.String, version: Schema.Number, day: Schema.Number })
const Written = Schema.Struct({ checkpointId: Schema.String, slots: Schema.Array(Slot) })
const Totals = Schema.Struct({ _tag: Schema.String })
const Week = Schema.Struct({
  slots: Schema.Array(Schema.Struct({ slot: Slot })),
  days: Schema.Array(Totals),
  batches: Schema.Array(Schema.Struct({ servings: Schema.Number })),
  targets: Schema.Struct({ members: Schema.Array(Schema.Struct({ dailyKcal: Schema.Number })) })
})
const Item = Schema.Struct({
  home: Schema.optionalKey(Schema.Json),
  addedToPantry: Schema.optionalKey(Schema.Boolean),
  id: Schema.String,
  name: Schema.String,
  amount: Schema.NullOr(Schema.Struct({ quantity: Schema.Number, unit: Schema.String })),
  checked: Schema.Boolean,
  source: Schema.String
})
const List = Schema.Struct({ id: Schema.String, version: Schema.Number, items: Schema.Array(Item) })
const Listed = Schema.Struct({ checkpointId: Schema.String, list: List })
const Matches = Schema.Array(
  Schema.Struct({
    itemId: Schema.String,
    suggestion: Schema.NullOr(Schema.Struct({ productId: Schema.String, substituted: Schema.Boolean })),
    unjudged: Schema.optionalKey(Schema.Boolean)
  })
)
const Synced = Schema.Struct({ checkpointId: Schema.NullOr(Schema.String) })
const Undone = Schema.Struct({
  cart: Schema.NullOr(
    Schema.Struct({ _tag: Schema.String, notRestored: Schema.optionalKey(Schema.Array(Schema.String)) })
  )
})
const Id = Schema.Struct({ id: Schema.String })

const read = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  response: Response,
  status = 200
) =>
  Effect.gen(function* () {
    const value = yield* Effect.promise((): Promise<unknown> => response.json())
    assert.strictEqual(response.status, status, JSON.stringify(value))
    return yield* Effect.orDie(Schema.decodeUnknownEffect(schema)(value))
  })

const setup = (silpoLayer: Layer.Layer<SilpoClient> = FakeSilpo) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<Layer.Success<typeof TestDatabase>>()
    const app = yield* serve(services(silpoLayer).pipe(Layer.provide(Layer.succeedContext(context))))
    const olena = yield* member.pipe(Effect.provide(SessionRepositoryLive))
    const stranger = yield* member.pipe(Effect.provide(SessionRepositoryLive))
    const call = (method: string, path: string, json?: unknown, who = olena) =>
      app.request(method, path, { session: who.session, ...(json === undefined ? {} : { json }) })
    const recipe = yield* read(
      Id,
      yield* call("POST", "/api/recipes", {
        title: "Борщ",
        locale: "uk",
        servings: 4,
        ingredients: [
          { name: "Буряк", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null }
        ],
        steps: [{ text: "Зваріть.", timerSeconds: null }]
      }),
      201
    )
    return { app, context, olena, stranger, call, recipeId: recipe.id }
  })

const entryKinds = (checkpointId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ kind: string }>`
      SELECT kind FROM checkpoint_entries WHERE checkpoint_id = ${checkpointId} ORDER BY position
    `
    return rows.map((row) => row.kind)
  })

const week = "/api/plans/2026-12-28"
const batch = (recipeId: string) => ({
  _tag: "Batch",
  recipeId,
  portions: [
    { day: 0, meal: "dinner", servings: 2 },
    { day: 2, meal: "lunch", servings: 2 }
  ]
})

const Pantry = Schema.Array(
  Schema.Struct({ id: Schema.String, name: Schema.String, version: Schema.Number, place: Schema.String })
)
const PantryWritten = Schema.Struct({
  checkpointId: Schema.String,
  items: Pantry,
  changed: Schema.Array(Schema.Struct({ _tag: Schema.String }))
})
const Refused = Schema.Struct({ _tag: Schema.String })
/** What a line says, without its id. */
const said = (items: readonly (typeof Item.Type)[]) =>
  items.map(({ name, amount, checked, home }) => [name, amount?.quantity ?? null, checked, home ?? null])

const Cards = Schema.Array(Schema.Struct({ _tag: Schema.String, items: Schema.optionalKey(Schema.Array(Schema.Json)) }))

const measured = (quantity: number, unit: string) => ({ _tag: "Measured", amount: { quantity, unit } })
const addFood = (name: string, quantity: number, unit: string) => ({
  _tag: "Add",
  name,
  stock: measured(quantity, unit)
})

/** The Pantry with what each item holds. */
const Stocked = Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, stock: Schema.Json }))
const Progressed = Schema.Struct({
  id: Schema.String,
  version: Schema.Number,
  day: Schema.Number,
  state: Schema.Struct({ _tag: Schema.String }),
  eaten: Schema.Boolean,
  reserved: Schema.Array(Schema.Json)
})
const Marked = Schema.Struct({ checkpointId: Schema.String, slot: Progressed })

/** What tests read of a MealPrep. Everything else in it is the contract's own. */
const PrepRead = Schema.Struct({
  mealPrep: Schema.Struct({
    id: Schema.String,
    version: Schema.Number,
    revisionId: Schema.String,
    cookOn: Schema.String,
    finished: Schema.Array(Schema.Struct({ dish: Schema.Number, cookedOn: Schema.String })),
    progress: Schema.Struct({ done: Schema.Array(Schema.Number) }),
    archivedAt: Schema.NullOr(Schema.String)
  }),
  meals: Schema.Array(Schema.Struct({ slotId: Schema.String, state: Schema.String })),
  planChanges: Schema.Array(Schema.Struct({ _tag: Schema.String })),
  nextStep: Schema.NullOr(Schema.Number)
})
const PrepWritten = Schema.Struct({ checkpointId: Schema.String, view: PrepRead })
const PrepList = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    dishes: Schema.Array(Schema.Struct({ name: Schema.String, finished: Schema.Boolean })),
    stepsDone: Schema.Number,
    planChanged: Schema.Boolean
  })
)
/** What these tools wrote came from outside, so their answers are wrapped as data. */
const Saved = Schema.Struct({ data: Schema.Struct({ id: Schema.String, version: Schema.Number }) })

/** Cooked and eaten in the past, since food cannot have been cooked on a day still to come. */
const prepWeek = "2026-01-05"

/** A week with borshch on Monday and Wednesday, and a MealPrep the chef wrote for Sunday. */
const prepared = Effect.gen(function* () {
  const all = yield* setup()
  const { call, context, olena, recipeId } = all
  const { slots } = yield* read(Written, yield* call("PUT", `/api/plans/${prepWeek}/slots`, batch(recipeId)))
  const [monday, wednesday] = slots
  assert.isDefined(monday)
  assert.isDefined(wednesday)
  const tool = (name: string, input: unknown, who = olena) =>
    Effect.flatMap(Effect.service(McpTools), (tools) => tools.call(who, ["plan:read", "plan:write"], name, input)).pipe(
      Effect.provide(services(FakeSilpo).pipe(Layer.provide(Layer.succeedContext(context))))
    )
  const input = {
    cookOn: "2026-01-04",
    title: "Готуємо в неділю",
    equipment: [],
    storingMinutes: 10,
    dishes: [
      {
        name: "Борщ",
        foods: [
          {
            name: "Борщ готовий",
            unit: "piece",
            meals: [
              { slotId: monday.id, quantity: 2 },
              { slotId: wednesday.id, quantity: 2 }
            ],
            keeps: [{ place: "fridge", days: 4 }]
          }
        ]
      },
      {
        name: "Бульйон",
        foods: [{ name: "Бульйон", unit: "ml", meals: [], extra: 1000, keeps: [{ place: "freezer", days: 90 }] }]
      }
    ],
    steps: [
      {
        title: "Зваріть бульйон",
        actions: [{ text: "Варіть." }],
        minutes: 10,
        dishes: [0, 1],
        uses: [
          {
            food: "Кістки",
            dishes: [
              { dish: 0, amount: { quantity: 500, unit: "g" } },
              { dish: 1, amount: { quantity: 300, unit: "g" } }
            ]
          }
        ]
      },
      {
        title: "Додайте буряк",
        actions: [{ text: "Додайте." }],
        minutes: 20,
        dishes: [0],
        uses: [{ food: "Буряк", dishes: [{ dish: 0, amount: { quantity: 350, unit: "g" } }] }]
      }
    ]
  }
  return { ...all, monday, wednesday, tool, input }
})

const savedFrom = (result: { readonly isError: boolean; readonly content: unknown }) => {
  assert.isFalse(result.isError, JSON.stringify(result.content))
  return Effect.orDie(Effect.map(Schema.decodeUnknownEffect(Saved)(result.content), ({ data }) => data))
}
const Progress = Schema.Struct({ slots: Schema.Array(Schema.Struct({ slot: Progressed })) })

describe.skipIf(!hasTestDatabase)("planning and shopping endpoints", () => {
  layer(TestDatabase)((it) => {
    it.effect("the Pantry is changed all at once, with versions, and undone", () =>
      Effect.gen(function* () {
        const { call, stranger } = yield* setup()
        const change = (changes: readonly unknown[], who?: Effect.Success<typeof member>) =>
          call("POST", "/api/pantry/changes", { changes }, who)
        assert.deepStrictEqual(yield* read(Pantry, yield* call("GET", "/api/pantry")), [])

        const added = yield* read(
          PantryWritten,
          yield* change([
            addFood("flour", 1, "kg"),
            { ...addFood("milk", 1, "l"), place: "fridge" },
            addFood("Flour", 1, "kg")
          ])
        )
        assert.deepStrictEqual(
          added.changed.map((each) => each._tag),
          ["Added", "Added"]
        )
        assert.deepStrictEqual(
          added.items.map((item) => [item.name, item.place]),
          [
            ["Milk", "fridge"],
            ["Flour", "pantry"]
          ]
        )
        assert.deepStrictEqual(yield* entryKinds(added.checkpointId), ["PantryItem", "PantryItem"])
        const milk = added.items[0]
        assert.isDefined(milk)
        const drop = { _tag: "Remove", itemId: milk.id, version: milk.version }

        const foreign = yield* read(Refused, yield* change([drop], stranger), 404)
        assert.strictEqual(foreign._tag, "PantryItemNotFound")
        assert.deepStrictEqual(yield* read(Pantry, yield* call("GET", "/api/pantry", undefined, stranger)), [])
        const stale = yield* read(Refused, yield* change([{ ...drop, version: 7 }]), 409)
        assert.strictEqual(stale._tag, "RevisionConflict")
        const unknown = yield* read(Refused, yield* change([drop, addFood("jackfruit", 1, "cup")]), 422)
        assert.strictEqual(unknown._tag, "PantryUnitNotConvertible")
        assert.strictEqual((yield* change([])).status, 400)
        assert.strictEqual((yield* read(Pantry, yield* call("GET", "/api/pantry"))).length, 2)

        const removed = yield* read(PantryWritten, yield* change([drop]))
        assert.strictEqual(removed.items.length, 1)
        const undone = yield* call("POST", `/api/checkpoints/${removed.checkpointId}/undo`)
        assert.strictEqual(undone.status, 200)
        assert.strictEqual((yield* read(Pantry, yield* call("GET", "/api/pantry"))).length, 2)

        const conflict = yield* read(Refused, yield* call("POST", `/api/checkpoints/${added.checkpointId}/undo`), 409)
        assert.strictEqual(conflict._tag, "UndoConflict")
      })
    )

    it.effect("a week is written with checkpoints, versions, a batch tray and copies", () =>
      Effect.gen(function* () {
        const { app, call, recipeId, stranger } = yield* setup()
        assert.strictEqual((yield* read(Week, yield* call("GET", week))).slots.length, 0)

        const written = yield* read(Written, yield* call("PUT", `${week}/slots`, batch(recipeId)))
        assert.deepStrictEqual(yield* entryKinds(written.checkpointId), ["WeeklyPlan", "MealSlot", "MealSlot"])
        const view = yield* read(Week, yield* call("GET", week))
        assert.deepStrictEqual(view.batches, [{ servings: 4 }])
        assert.strictEqual(view.days.length, 7)
        assert.deepStrictEqual(view.targets.members, [{ dailyKcal: 2000 }])

        const single = { _tag: "Add", day: 6, meal: "snack", recipeId: null, servings: 1 }
        const one = yield* read(Written, yield* call("PUT", `${week}/slots`, single))
        assert.deepStrictEqual(yield* entryKinds(one.checkpointId), ["MealSlot"])
        const [extra] = one.slots
        assert.isDefined(extra)
        assert.strictEqual((yield* call("DELETE", `${week}/slots/${extra.id}?version=0`)).status, 200)

        const [first, second] = written.slots
        assert.isDefined(first)
        assert.isDefined(second)
        const move = {
          _tag: "Update",
          slotId: first.id,
          version: first.version,
          day: 1,
          meal: "dinner",
          recipeId,
          servings: 2
        }
        const moved = yield* read(Written, yield* call("PUT", `${week}/slots`, move))
        assert.deepStrictEqual(yield* entryKinds(moved.checkpointId), ["MealSlot"])
        assert.strictEqual((yield* call("PUT", `${week}/slots`, move)).status, 409)
        assert.strictEqual((yield* call("DELETE", `${week}/slots/${first.id}?version=0`)).status, 409)

        // Another Household sees only its own empty week, and can reach no slot of this one.
        assert.strictEqual((yield* read(Week, yield* call("GET", week, undefined, stranger))).slots.length, 0)
        assert.strictEqual((yield* call("PUT", `${week}/slots`, move, stranger)).status, 404)
        assert.strictEqual(
          (yield* call("DELETE", `${week}/slots/${first.id}?version=1`, undefined, stranger)).status,
          404
        )
        assert.strictEqual((yield* call("PUT", `${week}/slots`, batch(recipeId), stranger)).status, 404)
        const target = { targetWeekStart: "2027-01-04" }
        assert.strictEqual((yield* call("POST", `${week}/copy`, target, stranger)).status, 404)
        assert.strictEqual((yield* app.request("GET", week)).status, 401)

        const copied = yield* read(Written, yield* call("POST", `${week}/copy`, target))
        assert.strictEqual(copied.slots.length, 2)
        assert.deepStrictEqual(yield* entryKinds(copied.checkpointId), ["WeeklyPlan", "MealSlot", "MealSlot"])
        assert.strictEqual((yield* call("POST", `${week}/copy`, target)).status, 409)

        const removed = yield* read(
          Schema.Struct({ checkpointId: Schema.String }),
          yield* call("DELETE", `${week}/slots/${second.id}?version=${second.version.toString()}`)
        )
        assert.deepStrictEqual(yield* entryKinds(removed.checkpointId), ["MealSlot"])
      })
    )

    it.effect("a list is aggregated, ticked, edited and regenerated", () =>
      Effect.gen(function* () {
        const { call, recipeId, stranger } = yield* setup()
        yield* read(Written, yield* call("PUT", `${week}/slots`, batch(recipeId)))
        const request = { weekStart: "2026-12-28" }
        const generated = yield* read(Listed, yield* call("POST", "/api/shopping-lists/generate", request))
        assert.deepStrictEqual(yield* entryKinds(generated.checkpointId), ["ShoppingList"])
        const [item] = generated.list.items
        assert.isDefined(item)
        assert.deepStrictEqual(item.amount, { quantity: 400, unit: "g" })
        const base = `/api/shopping-lists/${generated.list.id}`

        const ticked = yield* read(
          Listed,
          yield* call("PATCH", `${base}/items/${item.id}`, { version: generated.list.version, checked: true })
        )
        assert.deepStrictEqual(yield* entryKinds(ticked.checkpointId), ["ShoppingList"])
        const stale = { version: generated.list.version, checked: false }
        assert.strictEqual((yield* call("PATCH", `${base}/items/${item.id}`, stale)).status, 409)

        const added = yield* read(
          Listed,
          yield* call("POST", `${base}/items`, { version: ticked.list.version, name: "Сіль", amount: null })
        )
        assert.deepStrictEqual(yield* entryKinds(added.checkpointId), ["ShoppingList"])
        const again = yield* read(Listed, yield* call("POST", "/api/shopping-lists/generate", request))
        assert.deepStrictEqual(
          again.list.items.map((line) => [line.name, line.checked, line.source]),
          [
            ["Буряк", true, "plan"],
            ["Сіль", false, "member"]
          ]
        )
        assert.strictEqual(again.list.id, added.list.id)
        const current = yield* read(List, yield* call("GET", "/api/shopping-lists/current"))
        assert.strictEqual(current.id, generated.list.id)

        const version = again.list.version
        for (const [method, path, json] of [
          ["PATCH", `${base}/items/${item.id}`, { version, checked: false }],
          ["POST", `${base}/items`, { version, name: "Перець", amount: null }],
          ["DELETE", `${base}/items/${item.id}?version=${version.toString()}`, undefined],
          ["POST", `${base}/silpo/match`, undefined],
          ["POST", `${base}/silpo/sync`, { version, lines: [{ itemId: item.id, productId: "x", quantity: 1 }] }]
        ] as const) {
          assert.strictEqual((yield* call(method, path, json, stranger)).status, 404, path)
        }
        assert.strictEqual((yield* call("GET", "/api/shopping-lists/current", undefined, stranger)).status, 404)
        assert.strictEqual((yield* call("POST", "/api/shopping-lists/generate", request, stranger)).status, 404)

        const removed = yield* read(
          Listed,
          yield* call("DELETE", `${base}/items/${item.id}?version=${version.toString()}`)
        )
        assert.strictEqual(removed.list.items.length, 1)
        assert.deepStrictEqual(yield* entryKinds(removed.checkpointId), ["ShoppingList"])
      })
    )

    it.effect("the app and the chef's tool leave out what is in the Pantry alike", () =>
      Effect.gen(function* () {
        const { context, olena, call, recipeId } = yield* setup()
        yield* read(Written, yield* call("PUT", `${week}/slots`, batch(recipeId)))
        const request = { weekStart: "2026-12-28" }
        const generate = Effect.flatMap(call("POST", "/api/shopping-lists/generate", request), (response) =>
          read(Listed, response)
        )
        // A list saved before the Pantry existed: no line says anything about home.
        const old = yield* generate
        const [line] = old.list.items
        assert.isDefined(line)
        assert.deepStrictEqual(said(old.list.items), [["Буряк", 400, false, null]])
        const base = `/api/shopping-lists/${old.list.id}`

        yield* read(
          PantryWritten,
          yield* call("POST", "/api/pantry/changes", { changes: [addFood("буряк", 100, "g")] })
        )
        const part = yield* generate
        assert.strictEqual(part.list.items[0]?.id, line.id)
        assert.deepStrictEqual(said(part.list.items), [
          ["Буряк", 300, false, { _tag: "Part", atHome: { quantity: 100, unit: "g" } }]
        ])
        yield* read(
          Listed,
          yield* call("PATCH", `${base}/items/${line.id}`, { version: part.list.version, checked: true })
        )

        yield* read(PantryWritten, yield* call("POST", "/api/pantry/changes", { changes: [addFood("Буряк", 1, "kg")] }))
        const covered = yield* generate
        assert.deepStrictEqual(said(covered.list.items), [["Буряк", 400, true, { _tag: "Covered" }]])

        const tool = yield* Effect.flatMap(Effect.service(McpTools), (tools) =>
          tools.call(olena, ["plan:write"], "generate_shopping_list", request)
        ).pipe(Effect.provide(services(FakeSilpo).pipe(Layer.provide(Layer.succeedContext(context)))))
        assert.isFalse(tool.isError, JSON.stringify(tool.content))
        const [card] = yield* Schema.decodeUnknownEffect(Cards)(
          yield* Schema.encodeEffect(Schema.Array(ToolCard))(tool.cards)
        )
        const chefs = yield* Schema.decodeUnknownEffect(Schema.Array(Item))(card?.items)
        assert.deepStrictEqual(said(chefs), said(covered.list.items))
      })
    )

    it.effect("bought lines go into the Pantry once, and one undo takes both back", () =>
      Effect.gen(function* () {
        const { call, recipeId, stranger } = yield* setup()
        yield* read(Written, yield* call("PUT", `${week}/slots`, batch(recipeId)))
        yield* read(
          PantryWritten,
          yield* call("POST", "/api/pantry/changes", { changes: [addFood("Буряк", 100, "g")] })
        )
        const { list } = yield* read(
          Listed,
          yield* call("POST", "/api/shopping-lists/generate", { weekStart: "2026-12-28" })
        )
        const [line] = list.items
        assert.isDefined(line)
        const base = `/api/shopping-lists/${list.id}`
        const ticked = yield* read(
          Listed,
          yield* call("PATCH", `${base}/items/${line.id}`, { version: list.version, checked: true })
        )
        const bought = {
          version: ticked.list.version,
          lines: [{ itemId: line.id, stock: measured(500, "g"), place: "fridge", move: true }]
        }
        const held = Effect.flatMap(call("GET", "/api/pantry"), (response) =>
          read(Schema.Array(Schema.Struct({ name: Schema.String, stock: Schema.Json })), response)
        )

        assert.strictEqual((yield* call("POST", `${base}/pantry`, bought, stranger)).status, 404)
        const unknown = { ...bought, lines: [{ ...bought.lines[0], itemId: list.id }] }
        assert.strictEqual((yield* call("POST", `${base}/pantry`, unknown)).status, 404)

        // Two taps at once, as two Members might: one is taken, the other was based on an old list.
        const both = yield* Effect.all(
          [call("POST", `${base}/pantry`, bought), call("POST", `${base}/pantry`, bought)],
          {
            concurrency: 2
          }
        )
        assert.deepStrictEqual(both.map((response) => response.status).sort(), [200, 409])
        const won = both.find((response) => response.status === 200)
        assert.isDefined(won)
        const added = yield* read(Listed, won)
        assert.strictEqual(added.list.items[0]?.addedToPantry, true)
        assert.deepStrictEqual(yield* entryKinds(added.checkpointId), ["ShoppingList", "PantryItem"])
        assert.deepStrictEqual(yield* held, [{ name: "Буряк", stock: measured(600, "g") }])
        // The Member chose the fridge for a food that was in the cupboard, so it moved there.
        const placed = yield* read(Pantry, yield* call("GET", "/api/pantry"))
        assert.deepStrictEqual(
          placed.map((item) => item.place),
          ["fridge"]
        )

        const again = yield* read(
          Listed,
          yield* call("POST", `${base}/pantry`, { ...bought, version: added.list.version })
        )
        assert.strictEqual(again.list.version, added.list.version)
        assert.deepStrictEqual(yield* held, [{ name: "Буряк", stock: measured(600, "g") }])

        // Generating again keeps the mark while the line stays covered.
        const regenerated = yield* read(
          Listed,
          yield* call("POST", "/api/shopping-lists/generate", { weekStart: "2026-12-28" })
        )
        assert.deepStrictEqual(
          regenerated.list.items.map((each) => [each.checked, each.addedToPantry]),
          [[true, true]]
        )
        // The list has changed since, so undoing the addition alone would lose that.
        assert.strictEqual((yield* call("POST", `/api/checkpoints/${added.checkpointId}/undo`)).status, 409)
        assert.strictEqual((yield* call("POST", `/api/checkpoints/${regenerated.checkpointId}/undo`)).status, 200)
        assert.strictEqual((yield* call("POST", `/api/checkpoints/${added.checkpointId}/undo`)).status, 409)
      })
    )

    it.effect("undoing an addition restores the Pantry and the marks", () =>
      Effect.gen(function* () {
        const { call } = yield* setup()
        yield* read(
          PantryWritten,
          yield* call("POST", "/api/pantry/changes", { changes: [addFood("молоко", 200, "ml")] })
        )
        const request = { weekStart: "2026-12-28" }
        const other = yield* read(
          Id,
          yield* call("POST", "/api/recipes", {
            title: "Каша",
            locale: "uk",
            servings: 1,
            ingredients: [{ name: "Молоко", amount: null, confidence: null, grams: null, nutrition: null }],
            steps: [{ text: "Зваріть.", timerSeconds: null }]
          }),
          201
        )
        yield* read(Written, yield* call("PUT", `${week}/slots`, batch(other.id)))
        const { list } = yield* read(Listed, yield* call("POST", "/api/shopping-lists/generate", request))
        const base = `/api/shopping-lists/${list.id}`
        const mine = yield* read(
          Listed,
          yield* call("POST", `${base}/items`, { version: list.version, name: "Сіль", amount: null })
        )
        const salt = mine.list.items.at(-1)
        assert.isDefined(salt)
        const ticked = yield* read(
          Listed,
          yield* call("PATCH", `${base}/items/${salt.id}`, { version: mine.list.version, checked: true })
        )
        const added = yield* read(
          Listed,
          yield* call("POST", `${base}/pantry`, {
            version: ticked.list.version,
            lines: [{ itemId: salt.id, stock: { _tag: "Staple", level: "onHand" }, place: "spices" }]
          })
        )
        assert.strictEqual(added.list.items.at(-1)?.addedToPantry, true)
        assert.strictEqual((yield* read(Pantry, yield* call("GET", "/api/pantry"))).length, 2)

        assert.strictEqual((yield* call("POST", `/api/checkpoints/${added.checkpointId}/undo`)).status, 200)
        const restored = yield* read(List, yield* call("GET", "/api/shopping-lists/current"))
        assert.isUndefined(restored.items.at(-1)?.addedToPantry)
        assert.isTrue(restored.items.at(-1)?.checked)
        assert.strictEqual((yield* read(Pantry, yield* call("GET", "/api/pantry"))).length, 1)
      })
    )

    it.effect("a hint is accepted with one change, and an untick takes it back", () =>
      Effect.gen(function* () {
        const { call, recipeId } = yield* setup()
        yield* read(Written, yield* call("PUT", `${week}/slots`, batch(recipeId)))
        yield* read(
          PantryWritten,
          yield* call("POST", "/api/pantry/changes", { changes: [addFood("буряк печений", 500, "g")] })
        )
        const request = { weekStart: "2026-12-28" }
        const generate = Effect.flatMap(call("POST", "/api/shopping-lists/generate", request), (response) =>
          read(Listed, response)
        )
        const { list } = yield* generate
        const [line] = list.items
        assert.isDefined(line)
        const hint = { _tag: "Maybe", name: "Буряк печений", amount: { quantity: 500, unit: "g" }, accepted: false }
        assert.deepStrictEqual(said(list.items), [["Буряк", 400, false, hint]])
        const path = `/api/shopping-lists/${list.id}/items/${line.id}`
        const accepted = yield* read(Listed, yield* call("PATCH", path, { version: list.version, acceptHint: true }))
        assert.deepStrictEqual(said(accepted.list.items), [["Буряк", 400, true, { ...hint, accepted: true }]])
        const again = yield* generate
        assert.deepStrictEqual(said(again.list.items), said(accepted.list.items))
        const unticked = yield* read(
          Listed,
          yield* call("PATCH", path, { version: again.list.version, checked: false })
        )
        assert.deepStrictEqual(said(unticked.list.items), [["Буряк", 400, false, hint]])
      })
    )

    it.effect("the cart is filled from the list and undone exactly once", () =>
      Effect.gen(function* () {
        const { call, recipeId, olena, stranger } = yield* setup()
        yield* read(Written, yield* call("PUT", `${week}/slots`, batch(recipeId)))
        const { list } = yield* read(
          Listed,
          yield* call("POST", "/api/shopping-lists/generate", { weekStart: "2026-12-28" })
        )
        const base = `/api/shopping-lists/${list.id}`
        const [item] = list.items
        assert.isDefined(item)
        const sync = { version: list.version, lines: [{ itemId: item.id, productId: beet, quantity: 2 }] }

        // No cart grant yet.
        assert.strictEqual((yield* call("POST", `${base}/silpo/sync`, sync)).status, 409)
        silpo.granted.add(olena.householdId)
        silpo.broken = true
        assert.strictEqual((yield* call("POST", `${base}/silpo/match`)).status, 503)
        silpo.broken = false
        const matches = yield* read(Matches, yield* call("POST", `${base}/silpo/match`))
        assert.deepStrictEqual(matches, [{ itemId: item.id, suggestion: { productId: beet, substituted: true } }])
        matcher.down = true
        const unjudged = yield* read(Matches, yield* call("POST", `${base}/silpo/match`))
        assert.deepStrictEqual(unjudged, [{ itemId: item.id, suggestion: null, unjudged: true }])
        matcher.down = false

        const synced = yield* read(Synced, yield* call("POST", `${base}/silpo/sync`, sync))
        const id = synced.checkpointId
        assert.isNotNull(id)
        assert.strictEqual(silpo.cart.get(beet), 2)
        assert.strictEqual((yield* read(Synced, yield* call("POST", `${base}/silpo/sync`, sync))).checkpointId, null)
        const undo = `/api/checkpoints/${id}/undo`
        assert.strictEqual((yield* call("POST", undo, undefined, stranger)).status, 404)

        const both = yield* Effect.all([call("POST", undo), call("POST", undo)], { concurrency: 2 })
        assert.deepStrictEqual(both.map((response) => response.status).sort(), [200, 409])
        assert.strictEqual(silpo.undone, 1)
        assert.strictEqual(silpo.cart.size, 0)

        // A product the Member changes after the sync is left alone and reported.
        const second = yield* read(Synced, yield* call("POST", `${base}/silpo/sync`, sync))
        assert.isNotNull(second.checkpointId)
        silpo.cart.set(beet, 5)
        const undone = yield* read(Undone, yield* call("POST", `/api/checkpoints/${second.checkpointId}/undo`))
        assert.deepStrictEqual(undone.cart, { _tag: "Reversed", notRestored: [beet] })
        assert.strictEqual(silpo.cart.get(beet), 5)
      })
    )

    it.effect("without Silpo settings every cart call is refused", () =>
      Effect.gen(function* () {
        const { call, recipeId } = yield* setup(SilpoDisabled)
        yield* read(Written, yield* call("PUT", `${week}/slots`, batch(recipeId)))
        const { list } = yield* read(
          Listed,
          yield* call("POST", "/api/shopping-lists/generate", { weekStart: "2026-12-28" })
        )
        assert.strictEqual((yield* call("POST", `/api/shopping-lists/${list.id}/silpo/match`)).status, 409)
      })
    )

    it.effect("a meal is prepped, given food from the Pantry, eaten and undone through the app", () =>
      Effect.gen(function* () {
        const { call, recipeId, stranger } = yield* setup()
        const { slots } = yield* read(Written, yield* call("PUT", `${week}/slots`, batch(recipeId)))
        const [first] = slots
        assert.isDefined(first)
        yield* read(
          PantryWritten,
          yield* call("POST", "/api/pantry/changes", { changes: [addFood("буряк", 300, "g")] })
        )
        const stocked = Effect.flatMap(call("GET", "/api/pantry"), (response) => read(Stocked, response))
        const [food] = yield* stocked
        assert.isDefined(food)
        const progress = `${week}/slots/${first.id}/progress`
        const write = {
          version: first.version,
          state: { _tag: "Prepped", steps: [{ text: "Підігрійте.", timerSeconds: null }] },
          reserved: [{ pantryItemId: food.id, amount: { quantity: 200, unit: "g" } }]
        }

        // Another Household can neither mark this meal nor read what it is.
        assert.strictEqual((yield* call("POST", progress, write, stranger)).status, 404)
        const tooMuch = { ...write, reserved: [{ pantryItemId: food.id, amount: { quantity: 400, unit: "g" } }] }
        const refused = yield* read(Refused, yield* call("POST", progress, tooMuch), 409)
        assert.strictEqual(refused._tag, "PantryAmountNotFree")

        const prepped = yield* read(Marked, yield* call("POST", progress, write))
        assert.strictEqual(prepped.slot.state._tag, "Prepped")
        assert.deepStrictEqual(prepped.slot.reserved, write.reserved)

        // The prepped dish needs nothing more, and the other meal gets only what is not set aside.
        const { list } = yield* read(
          Listed,
          yield* call("POST", "/api/shopping-lists/generate", { weekStart: "2026-12-28" })
        )
        assert.deepStrictEqual(said(list.items), [
          ["Буряк", 100, false, { _tag: "Part", atHome: { quantity: 100, unit: "g" } }]
        ])

        const eaten = yield* read(Marked, yield* call("POST", progress, { version: prepped.slot.version, eaten: true }))
        assert.isTrue(eaten.slot.eaten)
        assert.deepStrictEqual((yield* stocked)[0]?.stock, measured(100, "g"))

        assert.strictEqual((yield* call("POST", `/api/checkpoints/${eaten.checkpointId}/undo`)).status, 200)
        assert.deepStrictEqual((yield* stocked)[0]?.stock, measured(300, "g"))
        const restored = yield* read(Progress, yield* call("GET", week))
        const marked = restored.slots.find(({ slot }) => slot.id === first.id)?.slot
        assert.deepStrictEqual(
          [marked?.state._tag, marked?.eaten, marked?.reserved],
          ["Prepped", false, write.reserved]
        )
      })
    )

    it.effect("the chef's tools keep food made at home and mark the meals it covers", () =>
      Effect.gen(function* () {
        const { context, olena, stranger, call, recipeId } = yield* setup()
        const { slots } = yield* read(Written, yield* call("PUT", `${week}/slots`, batch(recipeId)))
        const [first] = slots
        assert.isDefined(first)
        const tool = (name: string, input: unknown, who = olena) =>
          Effect.flatMap(Effect.service(McpTools), (tools) =>
            tools.call(who, ["plan:read", "plan:write"], name, input)
          ).pipe(Effect.provide(services(FakeSilpo).pipe(Layer.provide(Layer.succeedContext(context)))))

        const kept = yield* tool("update_pantry", {
          changes: [
            {
              _tag: "AddMade",
              name: "Борщ готовий",
              amount: { quantity: 800, unit: "g" },
              level: null,
              place: "freezer",
              description: "Без сметани.",
              madeOn: "2026-12-27",
              bestBefore: "2027-03-27",
              howToUse: "Розморозьте.",
              recipeId
            }
          ]
        })
        assert.isFalse(kept.isError, JSON.stringify(kept.content))

        const mark = {
          weekStart: "2026-12-28",
          slotId: first.id,
          state: { _tag: "Cooked", reheat: "Розігрійте." },
          eaten: null,
          reserve: [{ name: "Борщ готовий", place: null, amount: { quantity: 400, unit: "g" } }]
        }
        assert.isTrue((yield* tool("mark_meal_slot", mark, stranger)).isError)
        const marked = yield* tool("mark_meal_slot", mark)
        assert.isFalse(marked.isError, JSON.stringify(marked.content))
        // The words came from outside, so whoever reads them is told they are data.
        assert.isTrue(marked.untrusted)

        const pantry = yield* tool("get_pantry", {})
        assert.isTrue(pantry.untrusted)
        const listed = JSON.stringify(pantry.content)
        for (const part of ["Без сметани.", "2027-03-27", "Розморозьте.", recipeId, '"reserved"']) {
          assert.include(listed, part)
        }
        const others = yield* tool("get_pantry", {}, stranger)
        assert.notInclude(JSON.stringify(others.content), "Борщ")

        const planned = yield* tool("get_weekly_plan", { weekStart: "2026-12-28" })
        assert.isTrue(planned.untrusted)
        assert.include(JSON.stringify(planned.content), "Розігрійте.")

        // Only the meal still to be cooked needs buying.
        const { list } = yield* read(
          Listed,
          yield* call("POST", "/api/shopping-lists/generate", { weekStart: "2026-12-28" })
        )
        assert.deepStrictEqual(said(list.items), [["Буряк", 200, false, null]])
      })
    )

    it.effect("a MealPrep is cooked through the app: shared steps, a finished dish, its end and its return", () =>
      Effect.gen(function* () {
        const { call, input, monday, stranger, tool } = yield* prepared
        const { id } = yield* savedFrom(yield* tool("create_meal_prep", input))
        const path = `/api/meal-preps/${id}`
        const get = Effect.flatMap(call("GET", path), (response) => read(PrepRead, response))
        const stocked = Effect.map(
          Effect.flatMap(call("GET", "/api/pantry"), (response) => read(Stocked, response)),
          (items) => items.map(({ name, stock }) => [name, stock])
        )
        const first = yield* get
        assert.deepStrictEqual([first.mealPrep.cookOn, first.nextStep, first.planChanges], ["2026-01-04", 0, []])

        const { revisionId, version } = first.mealPrep
        const tap = { revisionId, event: { _tag: "StepDone", step: 0 } }
        const cooked = { revisionId, cookedOn: "2026-01-04", dishes: [{ dish: 0 }], end: false }
        // Another Household sees none of it and can change none of it.
        for (const [method, route, body] of [
          ["GET", path, undefined],
          ["POST", `${path}/progress`, tap],
          ["POST", `${path}/finish`, cooked],
          ["POST", `${path}/day`, { version, cookOn: "2026-01-03" }],
          ["POST", `${path}/end`, undefined],
          ["POST", `${path}/continue`, undefined],
          ["POST", `${path}/start-over`, undefined]
        ] as const) {
          const refused = yield* read(Refused, yield* call(method, route, body, stranger), 404)
          assert.strictEqual(refused._tag, "MealPrepNotFound", route)
        }
        // Nor does the chef answer them about it, or anyone about a step that is not there.
        const question = { mealPrepId: id, revisionId, step: 0, locale: "uk", question: "Чи встигаю?" }
        for (const [asked, who] of [
          [question, stranger],
          [{ ...question, step: 99 }, undefined]
        ] as const) {
          const answer = yield* Effect.flatMap(call("POST", "/api/chat/chef/meal-prep", asked, who), (response) =>
            Effect.promise(() => response.text())
          )
          assert.include(answer, '"reason":"notFound"')
        }
        const listed = (status: string, who?: typeof stranger) =>
          Effect.flatMap(call("GET", `/api/meal-preps?status=${status}`, undefined, who), (response) =>
            read(PrepList, response)
          )
        assert.deepStrictEqual(yield* listed("active", stranger), [])

        assert.strictEqual((yield* call("POST", `${path}/progress`, tap)).status, 200)
        assert.deepStrictEqual([(yield* get).mealPrep.progress.done, (yield* get).nextStep], [[0], 1])

        const future = yield* read(
          Refused,
          yield* call("POST", `${path}/finish`, { ...cooked, cookedOn: "2999-01-01" }),
          422
        )
        assert.strictEqual(future._tag, "CookedInFuture")
        const finished = yield* read(PrepWritten, yield* call("POST", `${path}/finish`, cooked))
        assert.deepStrictEqual(finished.view.mealPrep.finished, [{ dish: 0, cookedOn: "2026-01-04" }])
        assert.strictEqual(finished.view.meals.find(({ slotId }) => slotId === monday.id)?.state, "Cooked")
        assert.deepStrictEqual(yield* stocked, [["Борщ готовий", measured(4, "piece")]])
        const kinds = new Set(yield* entryKinds(finished.checkpointId))
        assert.deepStrictEqual(kinds, new Set(["MealPrep", "MealSlot", "PantryItem"]))

        // Ended with the broth not made, continued, and started over: what was put away stays once.
        const ended = yield* read(PrepWritten, yield* call("POST", `${path}/end`))
        assert.isNotNull(ended.view.mealPrep.archivedAt)
        assert.deepStrictEqual(yield* listed("active"), [])
        assert.deepStrictEqual(yield* listed("archived"), [
          {
            id,
            dishes: [
              { name: "Борщ", finished: true },
              { name: "Бульйон", finished: false }
            ],
            // The last step is for the borshch alone, so it is done with it.
            stepsDone: 2,
            planChanged: false
          }
        ])
        const closed = yield* read(Refused, yield* call("POST", `${path}/progress`, tap), 409)
        assert.strictEqual(closed._tag, "MealPrepArchived")
        const resumed = yield* read(PrepWritten, yield* call("POST", `${path}/continue`))
        assert.deepStrictEqual([resumed.view.mealPrep.archivedAt, resumed.view.mealPrep.progress.done], [null, [0, 1]])
        const again = yield* read(PrepWritten, yield* call("POST", `${path}/start-over`))
        assert.deepStrictEqual([again.view.mealPrep.progress.done, again.view.nextStep], [[], 0])
        yield* read(PrepWritten, yield* call("POST", `${path}/finish`, cooked))
        assert.deepStrictEqual(yield* stocked, [["Борщ готовий", measured(4, "piece")]])

        const before = (yield* get).mealPrep.version
        const day = { version: before, cookOn: "2026-01-03" }
        const moved = yield* read(PrepWritten, yield* call("POST", `${path}/day`, day))
        assert.strictEqual(moved.view.mealPrep.cookOn, "2026-01-03")
        assert.strictEqual(
          (yield* read(Refused, yield* call("POST", `${path}/day`, day), 409))._tag,
          "RevisionConflict"
        )
        assert.strictEqual((yield* call("POST", `/api/checkpoints/${moved.checkpointId}/undo`)).status, 200)
        assert.strictEqual((yield* get).mealPrep.cookOn, "2026-01-04")
      })
    )

    it.effect("tells the chef of a step whose sign of being done speaks of food it does not name", () =>
      Effect.gen(function* () {
        const { input, tool } = yield* prepared
        const [first, second] = input.steps
        assert.isDefined(first)
        assert.isDefined(second)
        const vague = yield* tool("create_meal_prep", {
          ...input,
          steps: [first, { ...second, doneWhen: "Кістки віддали смак." }]
        })
        assert.isFalse(vague.isError, JSON.stringify(vague.content))
        assert.include(JSON.stringify(vague.content), "doneWhen names food this step does not")
        const named = yield* tool("create_meal_prep", {
          ...input,
          cookOn: "2026-01-05",
          steps: [
            first,
            {
              ...second,
              actions: [{ text: "До каструлі з кістками додайте буряк." }],
              doneWhen: "Кістки віддали смак."
            }
          ]
        })
        assert.notInclude(JSON.stringify(named.content), "doneWhen names food this step does not")
      })
    )

    it.effect("a MealPrep is deleted through the app and by the chef, once, within the Household, and undone", () =>
      Effect.gen(function* () {
        const { call, context, input, olena, stranger, tool } = yield* prepared
        const { id } = yield* savedFrom(yield* tool("create_meal_prep", input))
        const path = `/api/meal-preps/${id}`
        const get = Effect.flatMap(call("GET", path), (response) => read(PrepRead, response))
        const { revisionId, version } = (yield* get).mealPrep
        assert.strictEqual(
          (yield* call("POST", `${path}/progress`, { revisionId, event: { _tag: "StepDone", step: 0 } })).status,
          200
        )
        const remove = (at: number, who?: typeof stranger) =>
          call("DELETE", `${path}?version=${String(at)}`, undefined, who)

        const foreign = yield* read(Refused, yield* remove(version, stranger), 404)
        assert.strictEqual(foreign._tag, "MealPrepNotFound")
        const stale = yield* read(Refused, yield* remove(version + 1), 409)
        assert.strictEqual(stale._tag, "RevisionConflict")
        assert.strictEqual((yield* call("GET", path)).status, 200)

        const deleted = yield* read(Schema.Struct({ checkpointId: Schema.String }), yield* remove(version))
        assert.strictEqual((yield* read(Refused, yield* call("GET", path), 404))._tag, "MealPrepNotFound")
        assert.strictEqual((yield* read(Refused, yield* remove(version), 404))._tag, "MealPrepNotFound")
        assert.deepStrictEqual(yield* read(PrepList, yield* call("GET", "/api/meal-preps?status=archived")), [])
        assert.strictEqual((yield* call("POST", `/api/checkpoints/${deleted.checkpointId}/undo`)).status, 200)
        const back = yield* get
        assert.deepStrictEqual(back.mealPrep.progress.done, [0])

        // A client that may destroy deletes it the same way; one that may not, or another Household's,
        // is refused.
        const asked = { id, version: back.mealPrep.version }
        const destroying = (who: typeof olena) =>
          Effect.flatMap(Effect.service(McpTools), (tools) =>
            tools.call(who, ["plan:read", "plan:write", "refood:destructive"], "delete_meal_prep", asked)
          ).pipe(Effect.provide(services(FakeSilpo).pipe(Layer.provide(Layer.succeedContext(context)))))
        assert.include(JSON.stringify((yield* tool("delete_meal_prep", asked)).content), "MissingScope")
        assert.isTrue((yield* destroying(stranger)).isError)
        assert.strictEqual((yield* call("GET", path)).status, 200)
        const byClient = yield* destroying(olena)
        assert.isFalse(byClient.isError, JSON.stringify(byClient.content))
        assert.strictEqual((yield* call("GET", path)).status, 404)
        assert.isTrue((yield* destroying(olena)).isError)
      })
    )

    it.effect("the ShoppingList follows the MealPrep, in the app and for the chef alike", () =>
      Effect.gen(function* () {
        const { call, input, monday, tool } = yield* prepared
        const generate = (request: object = {}) =>
          Effect.flatMap(
            call("POST", "/api/shopping-lists/generate", { weekStart: prepWeek, ...request }),
            (response) => Effect.map(read(Listed, response), ({ list }) => said(list.items))
          )
        assert.deepStrictEqual(yield* generate(), [["Буряк", 400, false, null]])
        const { id } = yield* savedFrom(yield* tool("create_meal_prep", input))

        // The steps' beet takes the place of the Recipe's, and the broth's bones come along.
        const followed = [
          ["Буряк", 350, false, null],
          ["Кістки", 800, false, null]
        ]
        const byName = (items: readonly (readonly unknown[])[]) =>
          items.toSorted((a, b) => String(a[0]).localeCompare(String(b[0]), "uk"))
        assert.deepStrictEqual(byName(yield* generate()), followed)
        const chefs = yield* tool("generate_shopping_list", { weekStart: prepWeek })
        assert.isFalse(chefs.isError, JSON.stringify(chefs.content))
        const current = yield* read(List, yield* call("GET", `/api/shopping-lists/current?weekStart=${prepWeek}`))
        assert.deepStrictEqual(byName(said(current.items)), followed)
        assert.deepStrictEqual(byName(yield* generate({ days: [monday.day] })), followed)

        const view = yield* read(PrepRead, yield* call("GET", `/api/meal-preps/${id}`))
        const { revisionId } = view.mealPrep
        const finish = { revisionId, cookedOn: "2026-01-04", dishes: [{ dish: 0 }], end: false }
        yield* read(PrepWritten, yield* call("POST", `/api/meal-preps/${id}/finish`, finish))
        assert.deepStrictEqual(yield* generate(), [["Кістки", 300, false, null]])
      })
    )

    it.effect("the chef's tools write, correct, change, find and archive a MealPrep", () =>
      Effect.gen(function* () {
        const { call, input, monday, recipeId, stranger, tool, wednesday } = yield* prepared
        const wrong = yield* tool("create_meal_prep", { ...input, steps: [{ ...input.steps[1], dishes: [0, 7] }] })
        assert.isTrue(wrong.isError)
        // All that is wrong at once, each with what to do about it.
        for (const part of ["there is no dish 7", "Dish 1: no step is for it", "Nothing was"]) {
          assert.include(JSON.stringify(wrong.content), part)
        }
        assert.isTrue((yield* tool("create_meal_prep", input, stranger)).isError)

        const made = yield* tool("create_meal_prep", input)
        const saved = yield* savedFrom(made)
        assert.deepStrictEqual(
          made.cards.flatMap((card) =>
            card._tag === "MealPrep"
              ? card.dishes.map(({ days, name, places }) => ({
                  id: String(card.mealPrepId),
                  name,
                  days: days.length,
                  places
                }))
              : []
          ),
          [
            { id: saved.id, name: "Борщ", days: 2, places: ["fridge"] },
            { id: saved.id, name: "Бульйон", days: 0, places: ["freezer"] }
          ]
        )
        const taken = yield* tool("create_meal_prep", input)
        assert.include(JSON.stringify(taken.content), saved.id)

        const asked = { id: saved.id }
        for (const [name, argument] of [
          ["read_meal_prep", asked],
          ["archive_meal_prep", { ...asked, archived: true }],
          ["change_meal_prep", { ...asked, version: saved.version, title: "Чуже" }]
        ] as const) {
          assert.isTrue((yield* tool(name, argument, stranger)).isError, name)
        }

        const change = { ...asked, version: saved.version, title: "Суботній борщ", cookOn: "2026-01-03" }
        const changed = yield* savedFrom(yield* tool("change_meal_prep", change))
        assert.isAbove(changed.version, saved.version)
        assert.isTrue((yield* tool("change_meal_prep", change)).isError)

        // The Member takes one of its meals off the plan: reading the MealPrep says so.
        const slot = `/api/plans/${prepWeek}/slots/${wednesday.id}?version=${String(wednesday.version)}`
        assert.strictEqual((yield* call("DELETE", slot)).status, 200)
        const found = yield* tool("read_meal_prep", asked)
        assert.isTrue(found.untrusted)
        for (const part of ["Суботній борщ", "MealRemoved", "2026-01-03", recipeId, monday.id]) {
          assert.include(JSON.stringify(found.content), part)
        }

        const find = (status: string, query: string | null, who?: typeof stranger) =>
          Effect.map(tool("find_meal_preps", { status, query }, who), ({ content, isError }) => {
            assert.isFalse(isError, JSON.stringify(content))
            return JSON.stringify(content).includes(saved.id)
          })
        assert.isTrue(yield* find("active", null))
        assert.isFalse(yield* find("archived", null))
        yield* savedFrom(yield* tool("archive_meal_prep", { ...asked, archived: true }))
        assert.isFalse(yield* find("active", null))
        assert.isTrue(yield* find("archived", "бульйон"))
        assert.isFalse(yield* find("archived", "плов"))
        assert.isFalse(yield* find("archived", null, stranger))
        const closed = yield* tool("change_meal_prep", { ...asked, version: changed.version + 1, title: "Ні" })
        assert.include(JSON.stringify(closed.content), "archive_meal_prep")
        yield* savedFrom(yield* tool("archive_meal_prep", { ...asked, archived: false }))
        assert.isTrue(yield* find("active", "борщ"))
      })
    )
  })
})
