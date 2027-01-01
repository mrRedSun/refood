import { assert, describe, layer } from "@effect/vitest"
import {
  AvatarRepositoryLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive,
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
  SilpoProductId
} from "@refood/domain"
import { HouseholdData, PlanningAccess } from "@refood/mcp-server"
import { SilpoClient, SilpoNotConnected, type SilpoSession, SilpoToolChanged } from "@refood/silpo"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpServer } from "effect/http"
import { SqlClient } from "effect/sql"
import { randomBytes, randomUUID } from "node:crypto"
import { RecipeAccess } from "../src/http/RecipeHandlers.ts"
import { ApiSettings } from "../src/Settings.ts"
import { SilpoDisabled } from "../src/Silpo.ts"
import { SilpoAccounts } from "../src/SilpoAccounts.ts"
import { TranslationLimiter } from "../src/TranslationLimiter.ts"
import { hashToken } from "../src/Tokens.ts"
import { fakeFetcher } from "./support/FakeMcp.ts"
import { serve, testSettings, UnusedMedia, UnusedOidc, UnusedTranslations } from "./support/TestApp.ts"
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
    PlanningAccess.layer.pipe(Layer.provide(HouseholdRepositoryLive)),
    silpoLayer,
    HouseholdData.layer,
    SilpoAccounts.disabled,
    UnusedChat,
    UnusedImports,
    UnusedMedia,
    AvatarRepositoryLive,
    UnusedOidc,
    UnusedTranslations,
    FakeMatcher,
    TranslationLimiter.layer,
    SecureRandom.layerWebCrypto,
    Layer.succeed(ApiSettings, testSettings("https://auth.test")),
    HttpServer.layerServices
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
  return { householdId, session: token }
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
    return { app, olena, stranger, call, recipeId: recipe.id }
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
const measured = (quantity: number, unit: string) => ({ _tag: "Measured", amount: { quantity, unit } })
const addFood = (name: string, quantity: number, unit: string) => ({
  _tag: "Add",
  name,
  stock: measured(quantity, unit)
})

describe.skipIf(!hasTestDatabase)("planning and shopping endpoints", () => {
  layer(TestDatabase)((it) => {
    it.effect("the Pantry is changed all at once, with versions, and undone", () =>
      Effect.gen(function* () {
        const { call, stranger } = yield* setup()
        const change = (
          changes: readonly unknown[],
          who?: { readonly householdId: HouseholdId; readonly session: string }
        ) => call("POST", "/api/pantry/changes", { changes }, who)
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
            ["milk", "fridge"],
            ["flour", "pantry"]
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
  })
})
