import { addRecipe, expect, inHousehold, person, test } from "./fixtures.ts"
import { expectFitsTheScreen, expectUsable, screens, themes } from "./layout.ts"

// Every tab, in every theme and both languages, at both sizes: nothing wider than the screen, and
// the main sections' own buttons free to press.

const tabs = ["/chat", "/recipes", "/plan?week=2027-01-04", "/pantry", "/profile"] as const

for (const [screenName, viewport] of Object.entries(screens)) {
  for (const locale of ["en", "uk"] as const) {
    test.describe(`${screenName}, ${locale}`, () => {
      test.use({ viewport, locale: locale === "uk" ? "uk-UA" : "en-GB" })

      test("every tab fits the screen in every theme", async ({ page, app }) => {
        await inHousehold(page, app, person(`Tour ${screenName} ${locale}`, locale))
        const id = await addRecipe(page, app)
        for (const theme of themes) {
          // The device's own choices, as Profile keeps them.
          await page.evaluate(
            `localStorage.setItem("refood.preferences", ${JSON.stringify(JSON.stringify({ theme, locale }))})`
          )
          for (const path of tabs) {
            await page.goto(`${app.origin}${path}`)
            await expect(page.locator("html")).toHaveAttribute("data-theme", theme)
            await expect(page.locator("html")).toHaveAttribute("lang", locale)
            const sections = page.getByRole("navigation").first()
            await expect(sections).toBeVisible()
            await expectFitsTheScreen(page)
            // A phone's tab bar holds buttons, a desktop's sidebar links.
            for (const section of await sections.getByRole("button").or(sections.getByRole("link")).all()) {
              await expectUsable(page, section)
            }
            // The page's last control, scrolled to, is not left under the tab bar.
            const controls = page.getByRole("main").getByRole("button").or(page.getByRole("main").getByRole("link"))
            if ((await controls.count()) > 0) await expectUsable(page, controls.last())
          }
          // A Recipe's page, which has no tab bar on a phone.
          await page.goto(`${app.origin}/recipes/${id}`)
          await expect(page.getByRole("heading").first()).toBeVisible()
          await expectFitsTheScreen(page)
        }
      })
    })
  }
}
