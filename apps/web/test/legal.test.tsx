// @vitest-environment happy-dom
import { screen } from "@testing-library/react"
import { SignInRequired } from "@refood/domain"
import { Effect } from "effect"
import { describe, expect, it, vi } from "vitest"
import { marta } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const href = async (name: string) => (await screen.findByRole("link", { name })).getAttribute("href")

describe("the privacy policy and terms of use", () => {
  it("are linked from the sign-in screen in the browser's language", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["uk-UA"])
    renderApp("/chat", { api: fakeApi({ me: Effect.fail(new SignInRequired()) }) })
    expect(await href("Політика конфіденційності")).toBe("/privacy?lang=uk")
    expect(await href("Умови користування")).toBe("/terms?lang=uk")
  })

  it("are linked from Profile in the Member's language", async () => {
    renderApp("/profile", { api: fakeApi({ me: Effect.succeed({ ...marta, locale: "en" }) }) })
    expect(await href("Privacy policy")).toBe("/privacy?lang=en")
    expect(await href("Terms of use")).toBe("/terms?lang=en")
  })
})
