import { assert } from "@effect/vitest"
import { HouseholdView, RecipeView, SignedInMember } from "@refood/domain"
import { Context, Effect, Layer, Schema } from "effect"
import type { FakePerson } from "../../support/FakeIssuer.ts"
import { type Browser, json } from "./Browser.ts"
import { startApp, startAppWith } from "./E2eApp.ts"

// What the end-to-end scenarios share: the running app as a service, and Members signed in
// through the test issuer.

export class E2e extends Context.Service<E2e, Effect.Success<typeof startApp>>()("@refood/api/test/E2e") {
  static readonly layer = Layer.effect(E2e, startApp)
  /** The app with more configuration, such as Silpo's settings. */
  static readonly layerWith = (config: Readonly<Record<string, string>>) => Layer.effect(E2e, startAppWith(config))
}

export const Tagged = Schema.Struct({ _tag: Schema.String })

let people = 0

/** Someone new at the issuer, so each test signs in Members of its own. */
export const person = (name: string, locale: FakePerson["locale"] = "en"): FakePerson => {
  people += 1
  return { subject: `e2e-${String(people)}-${name.toLowerCase()}`, name, locale }
}

/** Signs `who` in through the whole redirect dance, ending on `returnTo`. */
export const signIn = (browser: Browser, who: FakePerson, returnTo = "/auth/me") =>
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
    const { browser, member } = yield* signedIn(who)
    const created = yield* browser.request("POST", "/households", { json: { name } })
    assert.strictEqual(created.status, 201)
    return { browser, member, household: yield* json(HouseholdView, created) }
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
    const created = yield* browser.request("POST", "/recipes", { json: beetSalad(title) })
    assert.strictEqual(created.status, 201)
    return yield* json(RecipeView, created)
  })
