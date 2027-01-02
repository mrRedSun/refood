import { expect, inHousehold, person, recipePageUrl, test } from "./fixtures.ts"
import { expectUsable, press, screens } from "./layout.ts"

for (const [screenName, viewport] of Object.entries(screens)) {
  test.describe(screenName, () => {
    test.use({ viewport, locale: "en-GB" })

    test("imports a Recipe from a link, showing its progress", async ({ page, app }) => {
      await inHousehold(page, app, person(`Import ${screenName}`))
      await page.goto(`${app.origin}/recipes`)
      await press(page.getByRole("button", { name: "Add recipe" }).first())

      const sheet = page.getByRole("dialog", { name: "Add a recipe" })
      const link = sheet.getByLabel("Link to a recipe page")
      await expectUsable(page, link)
      await link.fill(recipePageUrl)
      await press(sheet.getByRole("button", { name: "Import", exact: true }))

      await expect(sheet.getByRole("list", { name: "Import progress" })).toBeVisible()
      await expect(sheet.getByText("Your recipe is ready")).toBeVisible()
      const open = sheet
        .getByRole("button", { name: "Open recipe" })
        .or(sheet.getByRole("link", { name: "Open recipe" }))
      await expectUsable(page, open)
      await press(open)
      await expect(page.getByRole("heading", { name: "Beet salad with dill" })).toBeVisible()
      await expectUsable(page)
    })
  })
}
