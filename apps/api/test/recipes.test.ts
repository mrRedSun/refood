import { assert, describe, it } from "@effect/vitest"
import { HouseholdId, MemberId } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { randomBytes, randomUUID } from "node:crypto"
import { hashToken } from "../src/Tokens.ts"
import { type FakeRecipeState, fakeRecipeAccess } from "./support/FakeRecipes.ts"
import { addSession, emptyState, type FakeState } from "./support/Fakes.ts"
import { makeTestApp } from "./support/TestApp.ts"

const borshch = (title = "Борщ", servings = 4) => ({
  title,
  locale: "uk",
  servings,
  ingredients: [
    { name: "Буряк", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null }
  ],
  steps: [{ text: "Зваріть бульйон.", timerSeconds: null }]
})

/** A signed-in Member of a Household, made directly in the fake state. */
const member = (state: FakeState, name: string, household: Option.Option<HouseholdId>) =>
  Effect.gen(function* () {
    const id = MemberId.make(randomUUID())
    state.members.set(id, { subject: `subject-${name}`, displayName: name, locale: "uk", householdId: household })
    const session = randomBytes(32).toString("base64url")
    yield* addSession(state, id, hashToken(session))
    return { id, session }
  })

const View = Schema.Struct({
  id: Schema.String,
  revisionId: Schema.String,
  revisionNumber: Schema.Number,
  version: Schema.Number,
  content: Schema.Struct({ title: Schema.String, servings: Schema.Number })
})
const Entries = Schema.Array(Schema.Struct({ id: Schema.String, number: Schema.Number }))
const Changes = Schema.Array(Schema.Struct({ _tag: Schema.String }))
const Tagged = Schema.Struct({ _tag: Schema.String })

const body = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, response: Response) =>
  Effect.promise((): Promise<unknown> => response.json()).pipe(
    Effect.flatMap((value) => Schema.decodeUnknownEffect(schema)(value)),
    Effect.orDie
  )

const setup = Effect.gen(function* () {
  const state = emptyState()
  const recipes: FakeRecipeState = new Map()
  const app = yield* makeTestApp(state, undefined, undefined, { recipes: fakeRecipeAccess(recipes) })
  const home = HouseholdId.make(randomUUID())
  const olena = yield* member(state, "Olena", Option.some(home))
  const stranger = yield* member(state, "Taras", Option.some(HouseholdId.make(randomUUID())))
  const newcomer = yield* member(state, "Iryna", Option.none())
  return { app, olena, stranger, newcomer, recipes }
})

describe("recipe endpoints", () => {
  it.live("create, read, revise, list, history, diff and restore append revisions", () =>
    Effect.gen(function* () {
      const { app, olena } = yield* setup
      const created = yield* app.request("POST", "/api/recipes", { session: olena.session, json: borshch() })
      assert.strictEqual(created.status, 201)
      const first = yield* body(View, created)
      assert.strictEqual(first.revisionNumber, 1)

      const revised = yield* body(
        View,
        yield* app.request("PUT", `/api/recipes/${first.id}`, {
          session: olena.session,
          json: { basedOn: first.revisionId, content: borshch("Борщ зелений", 6) }
        })
      )
      assert.strictEqual(revised.revisionNumber, 2)

      const stale = yield* app.request("PUT", `/api/recipes/${first.id}`, {
        session: olena.session,
        json: { basedOn: first.revisionId, content: borshch("Інший") }
      })
      assert.strictEqual(stale.status, 409)
      assert.strictEqual((yield* body(Tagged, stale))._tag, "RevisionConflict")

      const listed = yield* body(
        Schema.Array(View),
        yield* app.request("GET", `/api/recipes?q=${encodeURIComponent("зелений")}`, { session: olena.session })
      )
      assert.deepStrictEqual(
        listed.map((recipe) => recipe.content.title),
        ["Борщ зелений"]
      )

      const history = yield* body(
        Entries,
        yield* app.request("GET", `/api/recipes/${first.id}/revisions`, { session: olena.session })
      )
      assert.deepStrictEqual(
        history.map((entry) => entry.number),
        [1, 2]
      )

      const diff = yield* body(
        Changes,
        yield* app.request("GET", `/api/recipes/${first.id}/diff?from=${first.revisionId}&to=${revised.revisionId}`, {
          session: olena.session
        })
      )
      assert.deepStrictEqual(
        diff.map((change) => change._tag),
        ["TitleChanged", "ServingsChanged"]
      )

      const restored = yield* body(
        View,
        yield* app.request("POST", `/api/recipes/${first.id}/restore`, {
          session: olena.session,
          json: { revisionId: first.revisionId, basedOn: revised.revisionId }
        })
      )
      assert.strictEqual(restored.revisionNumber, 3)
      assert.strictEqual(restored.content.title, "Борщ")
    })
  )

  it.live("delete leaves a tombstone that undelete brings back", () =>
    Effect.gen(function* () {
      const { app, olena } = yield* setup
      const recipe = yield* body(
        View,
        yield* app.request("POST", "/api/recipes", { session: olena.session, json: borshch() })
      )
      const stale = yield* app.request("DELETE", `/api/recipes/${recipe.id}?version=${String(recipe.version + 1)}`, {
        session: olena.session
      })
      assert.strictEqual(stale.status, 409)
      const removed = yield* app.request("DELETE", `/api/recipes/${recipe.id}?version=${String(recipe.version)}`, {
        session: olena.session
      })
      assert.strictEqual(removed.status, 204)
      assert.strictEqual(
        (yield* app.request("GET", `/api/recipes/${recipe.id}`, { session: olena.session })).status,
        404
      )
      const back = yield* body(
        View,
        yield* app.request("POST", `/api/recipes/${recipe.id}/undelete`, {
          session: olena.session,
          json: { version: recipe.version + 1 }
        })
      )
      assert.strictEqual(back.revisionNumber, 2)
      assert.strictEqual(
        (yield* app.request("GET", `/api/recipes/${recipe.id}`, { session: olena.session })).status,
        200
      )
    })
  )

  it.live("undelete of a Recipe whose content was purged is 410", () =>
    Effect.gen(function* () {
      const { app, olena, recipes } = yield* setup
      const recipe = yield* body(
        View,
        yield* app.request("POST", "/api/recipes", { session: olena.session, json: borshch() })
      )
      yield* app.request("DELETE", `/api/recipes/${recipe.id}?version=${String(recipe.version)}`, {
        session: olena.session
      })
      for (const row of recipes.values()) {
        row.purged = true
      }
      const response = yield* app.request("POST", `/api/recipes/${recipe.id}/undelete`, {
        session: olena.session,
        json: { version: recipe.version + 1 }
      })
      assert.strictEqual(response.status, 410)
      assert.strictEqual((yield* body(Tagged, response))._tag, "RevisionPurged")
    })
  )

  it.live("refuses another Household, a Member without one, a signed-out caller and a foreign origin", () =>
    Effect.gen(function* () {
      const { app, olena, stranger, newcomer } = yield* setup
      const recipe = yield* body(
        View,
        yield* app.request("POST", "/api/recipes", { session: olena.session, json: borshch() })
      )
      const calls: readonly (readonly [string, string, unknown])[] = [
        ["GET", `/api/recipes/${recipe.id}`, undefined],
        ["PUT", `/api/recipes/${recipe.id}`, { basedOn: recipe.revisionId, content: borshch("Чужий") }],
        ["DELETE", `/api/recipes/${recipe.id}?version=0`, undefined],
        ["POST", `/api/recipes/${recipe.id}/undelete`, { version: 1 }],
        ["GET", `/api/recipes/${recipe.id}/revisions`, undefined],
        ["GET", `/api/recipes/${recipe.id}/diff?from=${recipe.revisionId}&to=${recipe.revisionId}`, undefined],
        ["POST", `/api/recipes/${recipe.id}/restore`, { revisionId: recipe.revisionId, basedOn: recipe.revisionId }]
      ]
      for (const [method, path, json] of calls) {
        const response = yield* app.request(method, path, { session: stranger.session, json })
        assert.strictEqual(response.status, 404, `${method} ${path}`)
      }
      const theirs = yield* body(
        Schema.Array(View),
        yield* app.request("GET", "/api/recipes", { session: stranger.session })
      )
      assert.strictEqual(theirs.length, 0)
      assert.strictEqual((yield* app.request("GET", "/api/recipes", { session: newcomer.session })).status, 409)
      assert.strictEqual((yield* app.request("GET", "/api/recipes")).status, 401)
      const foreign = yield* app.request("POST", "/api/recipes", {
        session: olena.session,
        json: borshch(),
        origin: "https://evil.example"
      })
      assert.strictEqual(foreign.status, 403)
    })
  )

  it.live("refuses content the domain could not hold", () =>
    Effect.gen(function* () {
      const { app, olena } = yield* setup
      const response = yield* app.request("POST", "/api/recipes", { session: olena.session, json: borshch("", 0) })
      assert.strictEqual(response.status, 400)
    })
  )
})
