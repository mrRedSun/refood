import { test as base, type Page } from "@playwright/test"
import { Effect, Exit, Scope } from "effect"
import { fileURLToPath } from "node:url"
import type { FakePerson } from "../support/FakeIssuer.ts"
import { startApp } from "../e2e/support/E2eApp.ts"

/** The built web app, which the api serves as it does in production. */
const webDir = fileURLToPath(new URL("../../../web/dist/", import.meta.url))

/** Each worker's app listens on a port of its own, on localhost, where Chromium keeps `Secure` cookies. */
const portOf = (worker: number) => 4300 + worker

export type App = Effect.Success<ReturnType<typeof startApp>> & { readonly origin: string }

/** A recipe page the import flow reads, by its schema.org data. */
export const recipePageUrl = "https://recipes.example.com/beet-salad"

const documents = new Map([
  [
    recipePageUrl,
    {
      address: "93.184.216.34",
      html: `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Recipe",
        name: "Beet salad with dill",
        inLanguage: "en",
        recipeYield: 2,
        recipeIngredient: ["400 g beetroot", "1 tbsp dill"],
        recipeInstructions: ["Boil the beetroot.", "Grate it and add the dill."]
      })}</script></head><body><h1>Beet salad</h1></body></html>`
    }
  ]
])

/** A Recipe the flows plan and cook: two steps, the first with a one-minute timer. */
export const beetSalad = {
  title: "Beet salad",
  locale: "en",
  servings: 2,
  ingredients: [
    { name: "Beetroot", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null },
    { name: "Dill", amount: { quantity: 1, unit: "tbsp" }, confidence: null, grams: null, nutrition: null }
  ],
  steps: [
    { text: "Boil the beetroot.", timerSeconds: 60 },
    { text: "Grate it and add the dill.", timerSeconds: null }
  ]
}

let people = 0

/** Someone new at the issuer, so each test signs in Members of its own. */
export const person = (name: string, locale: FakePerson["locale"] = "en"): FakePerson => {
  people += 1
  return { subject: `browser-${String(people)}-${name.toLowerCase().replace(/\W+/gu, "-")}`, name, locale }
}

/** One app per worker, started before its first test and stopped, gracefully, after its last. */
export const test = base.extend<{ page: Page }, { app: App }>({
  app: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a fixture needs from this pattern.
    async ({}, use, workerInfo) => {
      const port = portOf(workerInfo.workerIndex)
      const origin = `http://localhost:${String(port)}`
      const scope = await Effect.runPromise(Scope.make())
      try {
        const started = await Effect.runPromise(
          startApp({ served: { origin, port, webDir }, documents }).pipe(Scope.provide(scope))
        )
        await use({ ...started, origin })
      } finally {
        // Stops the app and drops its database, also when it failed to start halfway.
        await Effect.runPromise(Scope.close(scope, Exit.void))
      }
    },
    { scope: "worker", timeout: 60_000 }
  ],
  page: async ({ page }, use) => {
    // Headless Chromium refuses to keep the screen on, and cooking mode would say so under its step.
    await page.addInitScript(() => {
      const sentinel = Object.assign(new EventTarget(), {
        released: false,
        type: "screen",
        onrelease: null,
        release: () => Promise.resolve()
      })
      Object.defineProperty(navigator, "wakeLock", { value: { request: () => Promise.resolve(sentinel) } })
    })
    await use(page)
  }
})

/**
 * Signs `who` in through the issuer, as the sign-in button does, and gives them a Household
 * through the api, for flows that start after sign-in. The page's own request context shares its
 * cookies, and sends `Origin` as the page would.
 */
export const inHousehold = async (page: Page, app: App, who: FakePerson, household = "Kovalenko kitchen") => {
  app.issuer.misbehave({ person: who })
  await page.goto(`${app.origin}/auth/sign-in?${new URLSearchParams({ returnTo: "/profile" }).toString()}`)
  const created = await page.request.post(`${app.origin}/api/households`, {
    data: { name: household },
    headers: { origin: app.origin }
  })
  if (created.status() !== 201) throw new Error(`Creating the Household answered ${String(created.status())}`)
}

/** Adds the beet salad to the signed-in Member's Household, and answers its id. */
export const addRecipe = async (page: Page, app: App): Promise<string> => {
  const created = await page.request.post(`${app.origin}/api/recipes`, {
    data: beetSalad,
    headers: { origin: app.origin }
  })
  if (created.status() !== 201) throw new Error(`Creating the Recipe answered ${String(created.status())}`)
  const recipe: unknown = await created.json()
  if (typeof recipe !== "object" || recipe === null || !("id" in recipe) || typeof recipe.id !== "string") {
    throw new Error("The created Recipe has no id")
  }
  return recipe.id
}

export { expect } from "@playwright/test"
