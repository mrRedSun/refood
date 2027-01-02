import type { Locator } from "@playwright/test"
import { Schema } from "effect"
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

const Invite = Schema.Struct({ url: Schema.String })

const boxOf = async (target: Locator) => {
  await expect(target).toBeVisible()
  const box = await target.boundingBox()
  if (box === null) throw new Error(`${target.toString()} has no box`)
  return { left: box.x, right: box.x + box.width, top: box.y, bottom: box.y + box.height }
}

/** The room between one block and the block under it, in whole pixels. */
const gap = async (above: Locator, below: Locator) => Math.round((await boxOf(below)).top - (await boxOf(above)).bottom)

test.describe("desktop layout", () => {
  test.use({ viewport: screens.desktop, locale: "en-GB" })

  test("the blocks above the week keep apart, and its row of days runs the panel's width", async ({
    page,
    app,
    browser
  }) => {
    await inHousehold(page, app, person("Spacing"))
    // A second Member, so the Plan offers whose week to show.
    const invited = await page.request.post(`${app.origin}/api/households/current/invites`, {
      headers: { origin: app.origin }
    })
    const invite = Schema.decodeUnknownSync(Invite)(await invited.json())
    const guest = await browser.newPage()
    app.issuer.misbehave({ person: person("Second") })
    await guest.goto(invite.url)
    await guest.getByRole("button").click()
    await guest.close()
    const recipeId = await addRecipe(page, app)
    // Far ahead, so that its meals are still to cook whenever the test runs, and a meal prep is offered.
    const later = "2099-01-05"
    await page.goto(`${app.origin}/plan?week=${later}`)

    const chips = page.getByRole("group", { name: "Whose week" })
    const card = page.getByRole("region", { name: "Nothing planned yet" })
    const days = page.getByRole("heading", { name: "Monday, January 5" }).locator("../..")
    const toolbar = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) })
    const monday = page.getByTestId("cell-0-breakfast")
    const sunday = page.getByTestId("cell-6-breakfast")

    expect(await gap(chips, card)).toBe(12)
    expect(await gap(card, days)).toBe(12)
    const panel = await boxOf(toolbar)
    expect(await boxOf(days)).toMatchObject({ left: panel.left, right: panel.right })
    const inset = await boxOf(card)
    expect((await boxOf(monday)).left).toBeCloseTo(inset.left, 0)
    expect((await boxOf(sunday)).right).toBeCloseTo(inset.right, 0)

    for (const day of [0, 1, 2]) {
      const planned = await page.request.put(`${app.origin}/api/plans/${later}/slots`, {
        data: { _tag: "Add", day, meal: "dinner", recipeId, servings: 2 },
        headers: { origin: app.origin }
      })
      expect(planned.status()).toBe(200)
    }
    await page.reload()

    const offer = page.getByRole("region", { name: "Meal prep" })
    // Both figures stand on one line, so their row is measured, not one of them.
    const figures = page.getByRole("region", { name: "Average day" }).locator("..")
    expect(await gap(chips, offer)).toBe(12)
    expect(await gap(offer, figures)).toBe(12)
    expect(await gap(figures, days)).toBe(12)
  })
})
