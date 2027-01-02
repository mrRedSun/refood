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
      const started = await Effect.runPromise(startApp({ served: { origin, port, webDir } }).pipe(Scope.provide(scope)))
      await use({ ...started, origin })
      await Effect.runPromise(Scope.close(scope, Exit.void))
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

export { expect } from "@playwright/test"
