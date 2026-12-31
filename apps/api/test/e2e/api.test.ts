import { assert, describe, it, layer } from "@effect/vitest"
import {
  CreatedInvite,
  HouseholdView,
  RecipeChangeView,
  RecipeView,
  RevisionEntry,
  SignedInMember,
  TranslatedRecipeView
} from "@refood/domain"
import { Context, Effect, Exit, Fiber, Layer, Option, Schema, Scope } from "effect"
import type { FakePerson } from "../support/FakeIssuer.ts"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { appOrigin, startApp } from "./support/E2eApp.ts"

// The assembled api over real HTTP: the server layer main.ts runs, Postgres migrated from empty,
// sign-in through a test OIDC issuer, and a scripted model. docs/testing.md says how to run it.

class E2e extends Context.Service<E2e, Effect.Success<typeof startApp>>()("@refood/api/test/E2e") {
  static readonly layer = Layer.effect(E2e, startApp)
}

const sessionCookie = "__Host-refood_session"
const signInCookie = "__Host-refood_sign_in"

const Tagged = Schema.Struct({ _tag: Schema.String })

let people = 0

/** Someone new at the issuer, so each test signs in Members of its own. */
const person = (name: string, locale: FakePerson["locale"] = "en"): FakePerson => {
  people += 1
  return { subject: `e2e-${String(people)}-${name.toLowerCase()}`, name, locale }
}

/** Signs `who` in through the whole redirect dance, ending on `returnTo`. */
const signIn = (browser: Browser, who: FakePerson, returnTo = "/api/auth/me") =>
  Effect.gen(function* () {
    const { issuer } = yield* E2e
    issuer.misbehave({ person: who })
    return yield* browser.navigate("GET", `/auth/sign-in?${new URLSearchParams({ returnTo }).toString()}`)
  })

/** A new browser, signed in as `who`, with the Member the app made for them. */
const signedIn = (who: FakePerson) =>
  Effect.gen(function* () {
    const app = yield* E2e
    const browser = app.browser()
    const landed = yield* signIn(browser, who)
    assert.strictEqual(landed.status, 200)
    return { browser, member: yield* json(SignedInMember, landed) }
  })

/** A new browser signed in as `who`, in a new Household called `name`. */
const inHousehold = (who: FakePerson, name: string) =>
  Effect.gen(function* () {
    const { browser } = yield* signedIn(who)
    const created = yield* browser.request("POST", "/api/households", { json: { name } })
    assert.strictEqual(created.status, 201)
    return { browser, household: yield* json(HouseholdView, created) }
  })

const beetSalad = (title = "Beet salad") => ({
  title,
  locale: "en",
  servings: 2,
  ingredients: [
    { name: "Beetroot", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null },
    { name: "Dill", amount: { quantity: 1, unit: "tbsp" }, confidence: null, grams: null, nutrition: null }
  ],
  steps: [
    { text: "Boil the beetroot.", timerSeconds: 2400 },
    { text: "Grate it and add the dill.", timerSeconds: null }
  ]
})

const createRecipe = (browser: Browser, title?: string) =>
  Effect.gen(function* () {
    const created = yield* browser.request("POST", "/api/recipes", { json: beetSalad(title) })
    assert.strictEqual(created.status, 201)
    return yield* json(RecipeView, created)
  })

const translationPath = (recipe: RecipeView, locale: string) =>
  `/api/recipes/${recipe.id}/revisions/${recipe.revisionId}/translations/${locale}`

describe.skipIf(!hasTestDatabase)(
  hasTestDatabase
    ? "the api end to end, over HTTP and Postgres"
    : "the api end to end (skipped: set REFOOD_TEST_DATABASE_URL to a Postgres server, see docs/testing.md)",
  () => {
    // Real clock and randomness: sessions, invites and the database all run on wall time.
    layer(E2e.layer, { timeout: "30 seconds", excludeTestServices: true })((it) => {
      it.effect("answers its health check", () =>
        Effect.gen(function* () {
          const page = yield* (yield* E2e).browser().request("GET", "/health")
          assert.strictEqual(page.status, 200)
          assert.deepStrictEqual(JSON.parse(page.text), { status: "ok" })
          assert.strictEqual(page.headers.get("x-content-type-options"), "nosniff")
        })
      )

      it.effect("signs a Member in through the provider and keeps them signed in by cookie", () =>
        Effect.gen(function* () {
          const app = yield* E2e
          const browser = app.browser()
          const before = yield* browser.request("GET", "/api/auth/me")
          assert.strictEqual(before.status, 401)
          assert.strictEqual((yield* json(Tagged, before))._tag, "SignInRequired")

          const start = yield* browser.request("GET", "/auth/sign-in?returnTo=%2Fapi%2Fauth%2Fme")
          assert.strictEqual(start.status, 302)
          const authorize = new URL(start.headers.get("location") ?? "")
          assert.strictEqual(`${authorize.origin}${authorize.pathname}`, `${app.issuer.issuer()}/authorize`)
          assert.strictEqual(authorize.searchParams.get("code_challenge_method"), "S256")
          assert.strictEqual(authorize.searchParams.get("redirect_uri"), `${appOrigin}/auth/callback`)
          assert.isTrue(Option.isSome(browser.cookie(signInCookie)))

          const olena = person("Olena", "uk")
          app.issuer.misbehave({ person: olena })
          const atIssuer = yield* browser.request("GET", authorize.href)
          assert.strictEqual(atIssuer.status, 302)
          const back = new URL(atIssuer.headers.get("location") ?? "")
          assert.strictEqual(`${back.origin}${back.pathname}`, `${appOrigin}/auth/callback`)

          const callback = yield* browser.request("GET", back.href)
          assert.strictEqual(callback.status, 302)
          assert.strictEqual(callback.headers.get("location"), "/api/auth/me")
          const setCookies = callback.headers.getSetCookie().join("\n")
          for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) {
            assert.include(setCookies, attribute)
          }
          assert.isTrue(Option.isSome(browser.cookie(sessionCookie)))
          assert.isTrue(Option.isNone(browser.cookie(signInCookie)))

          const me = yield* browser.request("GET", "/api/auth/me")
          assert.strictEqual(me.status, 200)
          const member = yield* json(SignedInMember, me)
          assert.strictEqual(member.displayName, "Olena")
          assert.strictEqual(member.locale, "uk")
          assert.isTrue(Option.isNone(member.householdId))

          // The same code cannot be used twice, and signing out ends the session.
          assert.strictEqual((yield* browser.request("GET", back.href)).status, 400)
          assert.strictEqual((yield* browser.request("POST", "/api/auth/sign-out")).status, 204)
          assert.strictEqual((yield* browser.request("GET", "/api/auth/me")).status, 401)
        })
      )

      it.effect("creates a Household, and a second Member joins it through the invite's confirm page", () =>
        Effect.gen(function* () {
          const app = yield* E2e
          const { browser: owner, household } = yield* inHousehold(person("Olena", "uk"), "Коваль")
          assert.strictEqual(household.members.length, 1)

          const createdInvite = yield* owner.request("POST", "/api/households/current/invites")
          assert.strictEqual(createdInvite.status, 201)
          const invite = yield* json(CreatedInvite, createdInvite)
          assert.strictEqual(new URL(invite.url).origin, appOrigin)

          // The invitee is not signed in yet: the link sends them through sign-in and back.
          const guest = app.browser()
          app.issuer.misbehave({ person: person("Taras") })
          const confirm = yield* guest.navigate("GET", invite.url)
          assert.strictEqual(confirm.status, 200)
          assert.strictEqual(confirm.url, invite.url)
          assert.include(confirm.headers.get("content-type") ?? "", "text/html")
          assert.include(confirm.text, "Join Коваль?")
          assert.include(confirm.text, "Olena invited you")
          assert.include(confirm.text, '<form method="post">')
          assert.notInclude(confirm.text, "<script")

          // Nothing joined yet: the confirm page itself changes nothing.
          const before = yield* guest.request("GET", "/api/households/current")
          assert.strictEqual(before.status, 409)

          // Confirming posts the form back to the same address, as a browser without JS would.
          const joined = yield* guest.request("POST", confirm.url, { form: {} })
          assert.strictEqual(joined.status, 303)
          assert.strictEqual(joined.headers.get("location"), "/")

          for (const browser of [owner, guest]) {
            const view = yield* json(HouseholdView, yield* browser.request("GET", "/api/households/current"))
            assert.strictEqual(view.household.id, household.household.id)
            assert.deepStrictEqual(view.members.map((member) => member.displayName).sort(), ["Olena", "Taras"])
          }

          // The invite was single use.
          const again = app.browser()
          app.issuer.misbehave({ person: person("Iryna") })
          assert.strictEqual((yield* again.navigate("GET", invite.url)).status, 410)
          const invites = yield* owner.request("GET", "/api/households/current/invites")
          assert.deepStrictEqual(
            (yield* json(Schema.Array(Schema.Struct({ status: Schema.String })), invites)).map((entry) => entry.status),
            ["Used"]
          )
        })
      )

      it.effect(
        "keeps a Recipe's whole life: create, find, revise, conflict, history, diff, restore, delete and undelete",
        () =>
          Effect.gen(function* () {
            const { browser } = yield* inHousehold(person("Olena"), "Kovals")
            const first = yield* createRecipe(browser)
            assert.strictEqual(first.revisionNumber, 1)
            assert.strictEqual(first.content.locale, "en")

            const listed = yield* json(Schema.Array(RecipeView), yield* browser.request("GET", "/api/recipes"))
            assert.deepStrictEqual(
              listed.map((recipe) => recipe.id),
              [first.id]
            )
            const found = yield* json(Schema.Array(RecipeView), yield* browser.request("GET", "/api/recipes?q=beet"))
            assert.deepStrictEqual(
              found.map((recipe) => recipe.id),
              [first.id]
            )
            const none = yield* json(Schema.Array(RecipeView), yield* browser.request("GET", "/api/recipes?q=borshch"))
            assert.strictEqual(none.length, 0)

            const got = yield* json(RecipeView, yield* browser.request("GET", `/api/recipes/${first.id}`))
            assert.strictEqual(got.revisionId, first.revisionId)

            const revised = yield* json(
              RecipeView,
              yield* browser.request("PUT", `/api/recipes/${first.id}`, {
                json: { basedOn: first.revisionId, content: beetSalad("Beet salad with dill") }
              })
            )
            assert.strictEqual(revised.revisionNumber, 2)

            const stale = yield* browser.request("PUT", `/api/recipes/${first.id}`, {
              json: { basedOn: first.revisionId, content: beetSalad("Lost update") }
            })
            assert.strictEqual(stale.status, 409)
            assert.strictEqual((yield* json(Tagged, stale))._tag, "RevisionConflict")

            const history = yield* json(
              Schema.Array(RevisionEntry),
              yield* browser.request("GET", `/api/recipes/${first.id}/revisions`)
            )
            assert.deepStrictEqual(
              history.map((entry) => entry.number),
              [1, 2]
            )

            const diff = yield* json(
              Schema.Array(RecipeChangeView),
              yield* browser.request(
                "GET",
                `/api/recipes/${first.id}/diff?from=${first.revisionId}&to=${revised.revisionId}`
              )
            )
            assert.deepStrictEqual(
              diff.map((change) => change._tag),
              ["TitleChanged"]
            )

            const restored = yield* json(
              RecipeView,
              yield* browser.request("POST", `/api/recipes/${first.id}/restore`, {
                json: { revisionId: first.revisionId, basedOn: revised.revisionId }
              })
            )
            assert.strictEqual(restored.revisionNumber, 3)
            assert.strictEqual(restored.content.title, "Beet salad")

            const removed = yield* browser.request(
              "DELETE",
              `/api/recipes/${first.id}?version=${String(restored.version)}`
            )
            assert.strictEqual(removed.status, 204)
            assert.strictEqual((yield* browser.request("GET", `/api/recipes/${first.id}`)).status, 404)
            const afterDelete = yield* json(Schema.Array(RecipeView), yield* browser.request("GET", "/api/recipes"))
            assert.strictEqual(afterDelete.length, 0)

            const back = yield* json(
              RecipeView,
              yield* browser.request("POST", `/api/recipes/${first.id}/undelete`, {
                json: { version: restored.version + 1 }
              })
            )
            assert.strictEqual(back.content.title, "Beet salad")
            assert.strictEqual((yield* browser.request("GET", `/api/recipes/${first.id}`)).status, 200)
          })
      )

      it.effect("reads a revision in Ukrainian from the model once, then from the cache until evicted", () =>
        Effect.gen(function* () {
          const { model } = yield* E2e
          const { browser } = yield* inHousehold(person("Olena"), "Kovals")
          const recipe = yield* createRecipe(browser)
          const callsBefore = model.calls.length

          const first = yield* browser.request("GET", translationPath(recipe, "uk"))
          assert.strictEqual(first.status, 200)
          const translated = yield* json(TranslatedRecipeView, first)
          assert.deepStrictEqual(translated.fields, {
            title: "translated",
            ingredients: "translated",
            steps: "translated"
          })
          assert.strictEqual(translated.content.title, "Салат з буряка")
          assert.deepStrictEqual(
            translated.content.ingredients.map((ingredient) => ingredient.name),
            ["Буряк", "Кріп"]
          )
          assert.deepStrictEqual(
            translated.content.steps.map((step) => [step.text, Option.getOrNull(step.timerSeconds)]),
            [
              ["Зварити буряк.", 2400],
              ["Натерти його й додати кріп.", null]
            ]
          )
          assert.strictEqual(translated.content.locale, "en", "the canonical language stays")
          assert.deepStrictEqual(
            translated.content.ingredients.map((ingredient) =>
              Option.getOrNull(Option.map(ingredient.amount, (amount): number => amount.quantity))
            ),
            [400, 1]
          )
          assert.isTrue(Option.isSome(translated.translatorVersion))
          assert.strictEqual(model.calls.length - callsBefore, 1)
          assert.strictEqual(model.calls.at(-1)?.tools, 0, "the translator calls the model without tools")

          const cached = yield* json(TranslatedRecipeView, yield* browser.request("GET", translationPath(recipe, "uk")))
          assert.deepStrictEqual(cached.content, translated.content)
          assert.strictEqual(model.calls.length - callsBefore, 1, "the second read comes from the cache")

          const titleOnly = yield* json(
            TranslatedRecipeView,
            yield* browser.request("GET", `${translationPath(recipe, "uk")}?fields=title`)
          )
          assert.strictEqual(titleOnly.fields.steps, "canonical")
          assert.strictEqual(model.calls.length - callsBefore, 1)

          const canonical = yield* json(
            TranslatedRecipeView,
            yield* browser.request("GET", translationPath(recipe, "en"))
          )
          assert.strictEqual(canonical.content.title, "Beet salad")
          assert.strictEqual(model.calls.length - callsBefore, 1, "the canonical language needs no model")

          assert.strictEqual((yield* browser.request("DELETE", translationPath(recipe, "uk"))).status, 204)
          const again = yield* json(TranslatedRecipeView, yield* browser.request("GET", translationPath(recipe, "uk")))
          assert.strictEqual(again.content.title, "Салат з буряка")
          assert.strictEqual(model.calls.length - callsBefore, 2, "after eviction the model is asked again")
        })
      )

      it.effect("answers a Member of another Household as if the Recipe did not exist", () =>
        Effect.gen(function* () {
          const { model } = yield* E2e
          const { browser: home } = yield* inHousehold(person("Olena"), "Kovals")
          const recipe = yield* createRecipe(home)
          assert.strictEqual((yield* home.request("GET", translationPath(recipe, "uk"))).status, 200)
          const callsBefore = model.calls.length

          const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
          const attempts: readonly (readonly [string, string, unknown])[] = [
            ["GET", `/api/recipes/${recipe.id}`, undefined],
            ["PUT", `/api/recipes/${recipe.id}`, { basedOn: recipe.revisionId, content: beetSalad("Taken over") }],
            ["DELETE", `/api/recipes/${recipe.id}?version=${String(recipe.version)}`, undefined],
            ["GET", `/api/recipes/${recipe.id}/revisions`, undefined],
            ["GET", `/api/recipes/${recipe.id}/diff?from=${recipe.revisionId}&to=${recipe.revisionId}`, undefined],
            [
              "POST",
              `/api/recipes/${recipe.id}/restore`,
              { revisionId: recipe.revisionId, basedOn: recipe.revisionId }
            ],
            ["GET", translationPath(recipe, "uk"), undefined],
            ["GET", translationPath(recipe, "en"), undefined],
            ["DELETE", translationPath(recipe, "uk"), undefined]
          ]
          for (const [method, path, body] of attempts) {
            const page = yield* stranger.request(method, path, body === undefined ? {} : { json: body })
            assert.strictEqual(page.status, 404, `${method} ${path}`)
          }
          const theirs = yield* json(Schema.Array(RecipeView), yield* stranger.request("GET", "/api/recipes?q=beet"))
          assert.strictEqual(theirs.length, 0)
          assert.strictEqual(model.calls.length, callsBefore, "a refused read never reaches the model")

          // The Recipe and its cached translation are untouched.
          const still = yield* json(RecipeView, yield* home.request("GET", `/api/recipes/${recipe.id}`))
          assert.strictEqual(still.revisionId, recipe.revisionId)
          assert.strictEqual((yield* home.request("GET", translationPath(recipe, "uk"))).status, 200)
          assert.strictEqual(model.calls.length, callsBefore)

          const { browser: newcomer } = yield* signedIn(person("Petro"))
          assert.strictEqual((yield* newcomer.request("GET", `/api/recipes/${recipe.id}`)).status, 409)
        })
      )

      it.effect("refuses a write without the app's own Origin", () =>
        Effect.gen(function* () {
          const app = yield* E2e
          const { browser } = yield* inHousehold(person("Olena"), "Kovals")
          for (const origin of [null, "https://evil.example", "http://refood.test"]) {
            const page = yield* browser.request("POST", "/api/recipes", { json: beetSalad(), origin })
            assert.strictEqual(page.status, 403, `Origin ${String(origin)}`)
            assert.strictEqual(page.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"), true)
          }
          const listed = yield* json(Schema.Array(RecipeView), yield* browser.request("GET", "/api/recipes"))
          assert.strictEqual(listed.length, 0, "no refused write took effect")

          // The invite confirm form is a write too.
          const invite = yield* json(CreatedInvite, yield* browser.request("POST", "/api/households/current/invites"))
          const guest = app.browser()
          app.issuer.misbehave({ person: person("Taras") })
          assert.strictEqual((yield* guest.navigate("GET", invite.url)).status, 200)
          const forged = yield* guest.request("POST", invite.url, { form: {}, origin: "https://evil.example" })
          assert.strictEqual(forged.status, 403)
          assert.strictEqual((yield* guest.request("GET", "/api/households/current")).status, 409)
          assert.strictEqual((yield* browser.request("POST", "/api/auth/sign-out", { origin: null })).status, 403)
          assert.strictEqual((yield* browser.request("GET", "/api/auth/me")).status, 200)
        })
      )
    })

    it.live("shuts down gracefully: stops accepting, lets an open request finish, then closes", () =>
      Effect.gen(function* () {
        const scope = yield* Scope.make()
        const app = yield* startApp.pipe(Scope.provide(scope))
        const browser = app.browser()
        assert.strictEqual((yield* browser.request("GET", "/health")).status, 200)
        const { browser: member } = yield* inHousehold(person("Olena"), "Kovals").pipe(Effect.provideService(E2e, app))
        const recipe = yield* createRecipe(member)

        // A translation is in flight, held inside the model, when shutdown begins.
        const held = yield* app.model.hold
        const inFlight = yield* Effect.forkChild(member.request("GET", translationPath(recipe, "uk")))
        yield* held.started
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))

        // New connections are refused once the server stops listening.
        const refused = yield* Effect.promise(async () => {
          for (let attempt = 0; attempt < 200; attempt += 1) {
            const outcome = await fetch(`${app.address}/health`).then(
              () => "answered" as const,
              () => "refused" as const
            )
            if (outcome === "refused") return true
            await new Promise((resolve) => setTimeout(resolve, 10))
          }
          return false
        })
        assert.isTrue(refused, "the server stopped accepting connections")

        yield* held.release
        const page = yield* Fiber.join(inFlight)
        assert.strictEqual(page.status, 200, "the open request finished")
        assert.strictEqual((yield* json(TranslatedRecipeView, page)).content.title, "Салат з буряка")
        yield* Fiber.join(closing)
      })
    )
  }
)
