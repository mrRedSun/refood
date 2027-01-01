import { assert } from "@effect/vitest"
import { HouseholdView, ImportProgressView, RecipeView, SignedInMember, StartedImport } from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import type { FakePerson } from "../../support/FakeIssuer.ts"
import { type Browser, json, type Page } from "./Browser.ts"
import { type AppOptions, startApp } from "./E2eApp.ts"

// What the end-to-end scenarios share: the running app, people who sign in to it, and their Recipes.

export class E2e extends Context.Service<E2e, Effect.Success<ReturnType<typeof startApp>>>()("@refood/api/test/E2e") {
  static readonly layerWith = (options: AppOptions) => Layer.effect(E2e, startApp(options))
  static readonly layer = E2e.layerWith({})
}

export const sessionCookie = "__Host-refood_session"
export const signInCookie = "__Host-refood_sign_in"

export const Tagged = Schema.Struct({ _tag: Schema.String })

let people = 0

/** Someone new at the issuer, so each test signs in Members of its own. */
export const person = (name: string, locale: FakePerson["locale"] = "en"): FakePerson => {
  people += 1
  return { subject: `e2e-${String(people)}-${name.toLowerCase()}`, name, locale }
}

/** Signs `who` in through the whole redirect dance, ending on `returnTo`. */
export const signIn = (browser: Browser, who: FakePerson, returnTo = "/api/auth/me") =>
  Effect.gen(function* () {
    const { issuer } = yield* E2e
    issuer.misbehave({ person: who })
    return yield* browser.navigate("GET", `/auth/sign-in?${new URLSearchParams({ returnTo }).toString()}`)
  })

/** A new browser, signed in as `who`, with the Member the app made for them. */
export const signedIn = (who: FakePerson) =>
  Effect.gen(function* () {
    const app = yield* E2e
    const browser = app.browser()
    const landed = yield* signIn(browser, who)
    assert.strictEqual(landed.status, 200)
    return { browser, member: yield* json(SignedInMember, landed) }
  })

/** A new browser signed in as `who`, in a new Household called `name`. */
export const inHousehold = (who: FakePerson, name: string) =>
  Effect.gen(function* () {
    const { browser } = yield* signedIn(who)
    const created = yield* browser.request("POST", "/api/households", { json: { name } })
    assert.strictEqual(created.status, 201)
    return { browser, household: yield* json(HouseholdView, created) }
  })

export const beetSalad = (title = "Beet salad") => ({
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

export const createRecipe = (browser: Browser, title?: string) =>
  Effect.gen(function* () {
    const created = yield* browser.request("POST", "/api/recipes", { json: beetSalad(title) })
    assert.strictEqual(created.status, 201)
    return yield* json(RecipeView, created)
  })

/**
 * A Recipe imported from pasted text, whose words count as outside text in a chat. `model` is the
 * app's scripted model, which reads the import.
 */
export const importedRecipe = (browser: Browser, model: { readonly extract: (extraction: unknown) => void }) =>
  Effect.gen(function* () {
    model.extract({
      found: true,
      title: "Beet salad",
      locale: "en",
      servings: 4,
      ingredients: [{ name: "Beetroot", quantity: 400, unit: "g", quote: "400 g beetroot" }],
      steps: ["Boil the beetroot."],
      englishSearch: "beet salad"
    })
    const started = yield* browser.request("POST", "/api/imports", {
      json: { _tag: "Text", text: "Beet salad: 400 g beetroot, boiled." }
    })
    assert.strictEqual(started.status, 202, started.text)
    const { id } = yield* json(StartedImport, started)
    const progress = yield* events(ImportProgressView, yield* browser.request("GET", `/api/imports/${id}/events`))
    const recipeId = Option.getOrThrow(progress.at(-1)?.recipeId ?? Option.none())
    return yield* json(RecipeView, yield* browser.request("GET", `/api/recipes/${recipeId}`))
  })

/** Another Member, who joins the Household of `owner` through an invite. */
export const joining = (owner: Browser, who: FakePerson) =>
  Effect.gen(function* () {
    const invite = yield* json(
      Schema.Struct({ url: Schema.String }),
      yield* owner.request("POST", "/api/households/current/invites")
    )
    const { browser } = yield* signedIn(who)
    assert.strictEqual((yield* browser.request("POST", invite.url, { form: {} })).status, 303)
    return browser
  })

/** The elements of a server-sent event response, each decoded with `schema`. */
export const events = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, page: Page) => {
  assert.strictEqual(page.status, 200, page.text)
  assert.include(page.headers.get("content-type") ?? "", "text/event-stream")
  assert.strictEqual(page.headers.get("cache-control"), "no-store")
  return Effect.forEach(
    page.text.split("\n").filter((line) => line.startsWith("data: ")),
    (line) => Effect.orDie(Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(line.slice("data: ".length)))
  )
}
