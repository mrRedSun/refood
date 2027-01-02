import { expect, test } from "@playwright/test"
import { expectFitsTheScreen, expectUsable, press } from "./layout.ts"

// The checks themselves: they must fail on the faults they are there to catch.

test.use({ viewport: { width: 390, height: 844 } })

test("fails when the page is wider than the screen", async ({ page }) => {
  await page.setContent(`<div style="width: 600px; height: 20px">too wide</div>`)
  await expect(expectFitsTheScreen(page)).rejects.toThrow(/wider than the screen/u)
})

test("fails when something covers the button to press", async ({ page }) => {
  await page.setContent(`
    <button style="position: fixed; bottom: 0; left: 0; width: 200px; height: 48px">Save</button>
    <nav style="position: fixed; bottom: 0; left: 0; right: 0; height: 64px; background: white">Tabs</nav>
  `)
  await expect(press(page.getByRole("button", { name: "Save" }))).rejects.toThrow(/covered by <nav> Tabs/u)
  await expect(expectUsable(page, page.getByRole("button", { name: "Save" }))).rejects.toThrow(/covered/u)
})

test("waits while a cover fades away, as a sheet that has just closed does", async ({ page }) => {
  await page.setContent(`
    <button>Undo</button>
    <div id="fading" style="position: fixed; inset: 0; background: white; opacity: 0.5"></div>
    <script>setTimeout(() => document.getElementById("fading").remove(), 400)</script>
  `)
  await press(page.getByRole("button", { name: "Undo" }))
})

test("passes a page that fits and a button that is free", async ({ page }) => {
  await page.setContent(`<button>Save</button>`)
  await expectUsable(page, page.getByRole("button", { name: "Save" }))
})
