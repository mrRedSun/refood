import { expect, person, test } from "./fixtures.ts"
import { expectUsable, press, screens, themes } from "./layout.ts"

for (const [screenName, viewport] of Object.entries(screens)) {
  for (const locale of ["en", "uk"] as const) {
    test(`signs in and starts a Household, ${screenName}, ${locale}`, async ({ page, app }) => {
      await page.setViewportSize(viewport)
      const who = person(`Ivanna ${screenName} ${locale}`, locale)
      app.issuer.misbehave({ person: who })
      const text =
        locale === "en"
          ? { signIn: "Sign in", profile: "Profile", name: "Household name", create: "Create" }
          : { signIn: "Увійти", profile: "Профіль", name: "Назва домогосподарства", create: "Створити" }

      await page.goto(`${app.origin}/profile`)
      const signIn = page.getByRole("button", { name: text.signIn })
      await expectUsable(page, signIn)
      await press(signIn)

      const name = page.getByLabel(text.name)
      await expectUsable(page, name)
      await name.fill("Kovalenko kitchen")
      await press(page.getByRole("button", { name: text.create }))
      await expect(page.getByText(/Kovalenko kitchen/u).first()).toBeVisible()
      await expectUsable(page, page.getByRole("navigation").first())
    })
  }
}

test("fits the screen in every theme", async ({ page, app }) => {
  await page.setViewportSize(screens.phone)
  app.issuer.misbehave({ person: person("Themes") })
  await page.goto(`${app.origin}/profile`)
  await press(page.getByRole("button", { name: "Sign in" }))
  await expect(page.getByLabel("Household name")).toBeVisible()
  for (const theme of themes) {
    await page.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
    await expectUsable(page, page.getByRole("button", { name: "Create" }))
  }
})
