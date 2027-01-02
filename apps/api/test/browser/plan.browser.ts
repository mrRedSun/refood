import { addRecipe, expect, inHousehold, person, test } from "./fixtures.ts"
import { expectUsable, press, screens } from "./layout.ts"

// A week of its own, so the flow doesn't depend on today's date.
const week = "/plan?week=2027-01-04"

for (const [screenName, viewport] of Object.entries(screens)) {
  test.describe(screenName, () => {
    // One pass with reduced motion: sheets and notices still open, and nothing waits on an animation.
    test.use({ viewport, locale: "en-GB", reducedMotion: screenName === "phone" ? "reduce" : "no-preference" })

    test("plans a dinner for the week, and Undo takes it off", async ({ page, app }) => {
      await inHousehold(page, app, person(`Plan ${screenName}`))
      await addRecipe(page, app)
      await page.goto(`${app.origin}${week}`)

      const add = page.getByRole("button", { name: "Add Dinner on Monday, January 4" })
      await expectUsable(page, add)
      await press(add)
      const sheet = page.getByRole("dialog")
      const recipe = sheet.getByRole("button", { name: "Beet salad" })
      await expectUsable(page, recipe)
      await press(recipe)

      const dish = page.getByRole("link", { name: "Open Beet salad, Dinner on Monday, January 4" })
      await expect(dish).toBeVisible()
      const undo = page.getByRole("button", { name: "Undo" })
      await expectUsable(page, undo)
      await press(undo)
      await expect(dish).toBeHidden()
      await expectUsable(page, add)
    })
  })
}
