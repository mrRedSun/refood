import { assert, describe, it } from "@effect/vitest"
import { HouseholdId, MemberId } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { randomBytes, randomUUID } from "node:crypto"
import type { TranslationLimits } from "../src/TranslationLimiter.ts"
import { hashToken } from "../src/Tokens.ts"
import { type FakeRecipeState, fakeRecipeAccess } from "./support/FakeRecipes.ts"
import { addSession, emptyState, type FakeState } from "./support/Fakes.ts"
import { type FakeTranslator, fakeTranslations, fakeTranslator } from "./support/FakeTranslations.ts"
import { makeTestApp } from "./support/TestApp.ts"

const holubtsi = {
  title: "Голубці",
  locale: "uk",
  servings: 6,
  ingredients: [
    { name: "Капуста", amount: { quantity: 1, unit: "piece" }, confidence: null, grams: 1500, nutrition: null },
    { name: "Рис", amount: { quantity: 200, unit: "g" }, confidence: null, grams: null, nutrition: null }
  ],
  steps: [
    { text: "Зварити рис.", timerSeconds: 900 },
    { text: "Загорнути начинку в листя.", timerSeconds: null }
  ]
}

const member = (state: FakeState, name: string, household: HouseholdId) =>
  Effect.gen(function* () {
    const id = MemberId.make(randomUUID())
    state.members.set(id, {
      subject: `subject-${name}`,
      displayName: name,
      locale: "en",
      householdId: Option.some(household)
    })
    const session = randomBytes(32).toString("base64url")
    yield* addSession(state, id, hashToken(session))
    return { id, session }
  })

const Created = Schema.Struct({ id: Schema.String, revisionId: Schema.String })
const Origin = Schema.Literals(["canonical", "translated"])
const Translated = Schema.Struct({
  recipeId: Schema.String,
  revisionId: Schema.String,
  locale: Schema.String,
  translatorVersion: Schema.NullOr(Schema.String),
  fields: Schema.Struct({ title: Origin, ingredients: Origin, steps: Origin }),
  content: Schema.Struct({
    title: Schema.String,
    locale: Schema.String,
    ingredients: Schema.Array(
      Schema.Struct({ name: Schema.String, amount: Schema.Unknown, grams: Schema.NullOr(Schema.Number) })
    ),
    steps: Schema.Array(Schema.Struct({ text: Schema.String, timerSeconds: Schema.NullOr(Schema.Number) }))
  })
})
const Tagged = Schema.Struct({ _tag: Schema.String, retryAfterSeconds: Schema.optional(Schema.Number) })

const body = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, response: Response) =>
  Effect.promise((): Promise<unknown> => response.json()).pipe(
    Effect.flatMap((value) => Schema.decodeUnknownEffect(schema)(value)),
    Effect.orDie
  )

const roomy: TranslationLimits = {
  member: { capacity: 100, refillPerHour: 100 },
  client: { capacity: 100, refillPerHour: 100 }
}

const setup = (limits: TranslationLimits = roomy, translator: FakeTranslator = fakeTranslator()) =>
  Effect.gen(function* () {
    const state = emptyState()
    const recipes: FakeRecipeState = new Map()
    const app = yield* makeTestApp(state, undefined, undefined, {
      recipes: fakeRecipeAccess(recipes),
      translations: fakeTranslations(recipes, translator, limits)
    })
    const home = HouseholdId.make(randomUUID())
    const olena = yield* member(state, "Olena", home)
    const petro = yield* member(state, "Petro", home)
    const stranger = yield* member(state, "Taras", HouseholdId.make(randomUUID()))
    const recipe = yield* body(
      Created,
      yield* app.request("POST", "/api/recipes", { session: olena.session, json: holubtsi })
    )
    const path = (locale: string, fields?: string) =>
      `/api/recipes/${recipe.id}/revisions/${recipe.revisionId}/translations/${locale}${fields === undefined ? "" : `?fields=${fields}`}`
    return { app, olena, petro, stranger, recipe, path, translator }
  })

describe("reading a Recipe in the other language", () => {
  it.live("answers the canonical language as it is, without the translator", () =>
    Effect.gen(function* () {
      const { app, olena, path, translator } = yield* setup()
      const read = yield* body(Translated, yield* app.request("GET", path("uk"), { session: olena.session }))
      assert.deepStrictEqual(read.fields, { title: "canonical", ingredients: "canonical", steps: "canonical" })
      assert.isNull(read.translatorVersion)
      assert.strictEqual(read.content.title, "Голубці")
      assert.strictEqual(translator.calls.length, 0)
    })
  )

  it.live("translates the fields asked for, lazily, and serves the rest from the cache", () =>
    Effect.gen(function* () {
      const { app, olena, path, translator } = yield* setup()
      const titleOnly = yield* body(
        Translated,
        yield* app.request("GET", path("en", "title"), { session: olena.session })
      )
      assert.strictEqual(titleOnly.content.title, "[en] Голубці")
      assert.deepStrictEqual(titleOnly.fields, { title: "translated", ingredients: "canonical", steps: "canonical" })
      assert.strictEqual(titleOnly.content.steps[0]?.text, "Зварити рис.")
      assert.strictEqual(titleOnly.translatorVersion, "1/test-model")
      assert.deepStrictEqual(
        translator.calls.map((call) => Object.keys(call.text)),
        [["title"]]
      )

      const whole = yield* body(Translated, yield* app.request("GET", path("en"), { session: olena.session }))
      assert.deepStrictEqual(whole.fields, { title: "translated", ingredients: "translated", steps: "translated" })
      // Only the fields missing from the cache went to the translator.
      assert.deepStrictEqual(Object.keys(translator.calls[1]?.text ?? {}), ["ingredients", "steps"])
      assert.deepStrictEqual(
        whole.content.ingredients.map((ingredient) => [ingredient.name, ingredient.amount, ingredient.grams]),
        [
          ["[en] Капуста", { quantity: 1, unit: "piece" }, 1500],
          ["[en] Рис", { quantity: 200, unit: "g" }, null]
        ]
      )
      assert.deepStrictEqual(
        whole.content.steps.map((step) => step.timerSeconds),
        [900, null]
      )
      assert.strictEqual(whole.content.locale, "uk")

      // A cache hit makes no model call, for any Member of the Household.
      yield* app.request("GET", path("en"), { session: olena.session })
      assert.strictEqual(translator.calls.length, 2)
    })
  )

  it.live("misses the cache after a translator version bump", () =>
    Effect.gen(function* () {
      const { app, olena, path, translator } = yield* setup()
      yield* app.request("GET", path("en"), { session: olena.session })
      translator.version = "2/test-model"
      const read = yield* body(Translated, yield* app.request("GET", path("en"), { session: olena.session }))
      assert.strictEqual(read.translatorVersion, "2/test-model")
      assert.strictEqual(translator.calls.length, 2)
    })
  )

  it.live("translates again after an entry is evicted", () =>
    Effect.gen(function* () {
      const { app, olena, path, translator } = yield* setup()
      yield* app.request("GET", path("en"), { session: olena.session })
      const evicted = yield* app.request("DELETE", path("en"), { session: olena.session })
      assert.strictEqual(evicted.status, 204)
      yield* app.request("GET", path("en"), { session: olena.session })
      assert.strictEqual(translator.calls.length, 2)
    })
  )

  it.live("limits cache misses per Member with a typed error, and never limits a hit", () =>
    Effect.gen(function* () {
      const tight: TranslationLimits = {
        member: { capacity: 1, refillPerHour: 6 },
        client: { capacity: 100, refillPerHour: 100 }
      }
      const { app, olena, petro, path, translator } = yield* setup(tight)
      assert.strictEqual((yield* app.request("GET", path("en", "title"), { session: olena.session })).status, 200)
      const limited = yield* app.request("GET", path("en", "steps"), { session: olena.session })
      assert.strictEqual(limited.status, 429)
      const error = yield* body(Tagged, limited)
      assert.strictEqual(error._tag, "TranslationRateLimited")
      assert.strictEqual(error.retryAfterSeconds, 600)
      assert.strictEqual((yield* app.request("GET", path("en", "title"), { session: olena.session })).status, 200)
      // Another Member has an allowance of their own.
      assert.strictEqual((yield* app.request("GET", path("en", "steps"), { session: petro.session })).status, 200)
      assert.strictEqual(translator.calls.length, 2)
    })
  )

  it.live("limits cache misses per client across Members", () =>
    Effect.gen(function* () {
      const tight: TranslationLimits = {
        member: { capacity: 100, refillPerHour: 100 },
        client: { capacity: 1, refillPerHour: 1 }
      }
      const { app, olena, petro, path } = yield* setup(tight)
      assert.strictEqual((yield* app.request("GET", path("en", "title"), { session: olena.session })).status, 200)
      assert.strictEqual((yield* app.request("GET", path("en", "steps"), { session: petro.session })).status, 429)
    })
  )

  it.live("answers a failed translation as TranslationFailed and caches nothing", () =>
    Effect.gen(function* () {
      const translator = fakeTranslator()
      translator.failing = true
      const { app, olena, path } = yield* setup(roomy, translator)
      const failed = yield* app.request("GET", path("en"), { session: olena.session })
      assert.strictEqual(failed.status, 503)
      assert.strictEqual((yield* body(Tagged, failed))._tag, "TranslationFailed")
      translator.failing = false
      assert.strictEqual((yield* app.request("GET", path("en"), { session: olena.session })).status, 200)
      assert.strictEqual(translator.calls.length, 2)
    })
  )

  it.live("refuses another Household, an unknown revision, a bad field and a signed-out caller", () =>
    Effect.gen(function* () {
      const { app, olena, stranger, recipe, path, translator } = yield* setup()
      for (const method of ["GET", "DELETE"]) {
        const response = yield* app.request(method, path("en"), { session: stranger.session })
        assert.strictEqual(response.status, 404, method)
        assert.strictEqual((yield* body(Tagged, response))._tag, "RecipeNotFound")
      }
      const unknown = `/api/recipes/${recipe.id}/revisions/${randomUUID()}/translations/en`
      assert.strictEqual((yield* app.request("GET", unknown, { session: olena.session })).status, 404)
      assert.strictEqual((yield* app.request("DELETE", unknown, { session: olena.session })).status, 404)
      assert.strictEqual((yield* app.request("GET", path("en", "amounts"), { session: olena.session })).status, 400)
      assert.strictEqual((yield* app.request("GET", path("fr"), { session: olena.session })).status, 400)
      assert.strictEqual((yield* app.request("GET", path("en"))).status, 401)
      const foreign = yield* app.request("DELETE", path("en"), {
        session: olena.session,
        origin: "https://evil.example"
      })
      assert.strictEqual(foreign.status, 403)
      assert.strictEqual(translator.calls.length, 0)
    })
  )
})
