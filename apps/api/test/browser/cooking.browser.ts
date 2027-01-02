import { addRecipe, expect, inHousehold, person, test } from "./fixtures.ts"
import { expectUsable, press, screens } from "./layout.ts"

for (const [screenName, viewport] of Object.entries(screens)) {
  test.describe(screenName, () => {
    test.use({ viewport, locale: "en-GB" })

    test("cooks a Recipe step by step, with a timer that runs out", async ({ page, app }) => {
      await inHousehold(page, app, person(`Cook ${screenName}`))
      const id = await addRecipe(page, app)
      // The fake clock leaves the browser's own animations on real time, so once it has jumped ahead a
      // sheet would wait that long to slide in. Without them the sheet moves on the page's clock.
      await page.addInitScript({ content: "delete Element.prototype.animate" })
      await page.clock.install()
      await page.goto(`${app.origin}/recipes/${id}`)

      await press(page.getByRole("button", { name: "Start cooking" }))
      await expect(page.getByText("Step 1 of 2")).toBeVisible()
      const start = page.getByRole("button", { name: "Start timer" })
      await expectUsable(page, start)
      // From here the clock moves only when it is told to, however slow the machine.
      await page.clock.pauseAt(Date.now() + 60_000)
      await press(start)
      await expect(page.getByRole("timer")).toHaveText("1:00")
      await page.clock.runFor(30_000)
      await expect(page.getByRole("timer")).toHaveText("0:30")
      await page.clock.runFor(31_000)
      await press(page.getByRole("button", { name: /change the timer, 0:00, Time is up/u }))
      await page.clock.runFor(1000)
      await expect(page.getByText("Time is up", { exact: true })).toBeVisible()
      await press(page.getByRole("button", { name: "Done, clear it" }).last())
      await page.clock.runFor(1000)
      await expect(start).toBeVisible()

      await press(page.getByRole("button", { name: "Next step" }))
      await page.clock.runFor(1000)
      await expect(page.getByText("Step 2 of 2")).toBeVisible()
      await expectUsable(page, page.getByRole("button", { name: "Done cooking" }))
    })
  })
}

test.describe("by keyboard only", () => {
  test.use({ viewport: { width: 1440, height: 900 }, locale: "en-GB" })

  test("turns the steps with the arrows and starts the timer with Space", async ({ page, app }) => {
    await inHousehold(page, app, person("Keys"))
    const id = await addRecipe(page, app)
    await page.goto(`${app.origin}/recipes/${id}`)

    const start = page.getByRole("button", { name: "Start cooking" })
    await start.focus()
    await page.keyboard.press("Enter")
    await expect(page.getByText("Step 1 of 2")).toBeVisible()
    await page.keyboard.press("Space")
    await expect(page.getByRole("timer")).toBeVisible()
    await page.keyboard.press("ArrowRight")
    await expect(page.getByText("Step 2 of 2")).toBeVisible()
    await page.keyboard.press("ArrowLeft")
    await expect(page.getByText("Step 1 of 2")).toBeVisible()
    await expectUsable(page)
  })
})
