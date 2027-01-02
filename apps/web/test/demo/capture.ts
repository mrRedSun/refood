import { expect, test, type Page } from "@playwright/test"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { demoNow, scenes, viewports, type Scene } from "./scenes.ts"

// Takes the README pictures of the demo page into docs/images, one per scene, and then the hero that
// opens the README: the laptop's week beside the phone's recipe. Run it with `pnpm readme:assets`.

const images = fileURLToPath(new URL("../../../../docs/images/", import.meta.url))
const imagePath = (name: string) => `${images}${name}.png`

/** Waits until the page has its words, fonts and pictures, and nothing is still moving in. */
const settled = async (page: Page, scene: Scene) => {
  await expect(page.getByText(scene.waitFor, { exact: false }).first()).toBeVisible()
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].map((image) => image.decode().catch(() => undefined)))
  })
  await page.waitForTimeout(400)
}

for (const scene of scenes) {
  test(scene.name, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: viewports[scene.device],
      deviceScaleFactor: scene.device === "phone" ? 2 : 1,
      colorScheme: scene.theme.endsWith("dark") ? "dark" : "light",
      hasTouch: scene.device === "phone",
      isMobile: scene.device === "phone",
      locale: scene.locale === "uk" ? "uk-UA" : "en-GB",
      timezoneId: "Europe/Kyiv",
      reducedMotion: "reduce"
    })
    // Headless Chromium refuses to keep the screen on, and cooking mode would say so under its step.
    await context.addInitScript(() => {
      const sentinel = Object.assign(new EventTarget(), {
        released: false,
        type: "screen",
        onrelease: null,
        release: () => Promise.resolve()
      })
      Object.defineProperty(navigator, "wakeLock", { value: { request: () => Promise.resolve(sentinel) } })
    })
    const page = await context.newPage()
    await page.clock.setFixedTime(new Date(demoNow))
    await page.goto(`/?scene=${scene.name}`)
    await settled(page, scene)
    await page.screenshot({ path: imagePath(scene.name) })
    await context.close()
  })
}

const dataUrl = (name: string) => `data:image/png;base64,${readFileSync(imagePath(name)).toString("base64")}`

test("hero", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1800, height: 900 }, deviceScaleFactor: 1 })
  await page.setContent(`<!doctype html>
    <style>
      body { margin: 0; width: 1800px; height: 900px; display: grid; place-items: center;
        background: linear-gradient(135deg, #e7efe5, #f6e3e4); font-family: system-ui, sans-serif; }
      .stage { position: relative; width: 1680px; height: 800px; }
      .laptop { position: absolute; left: 0; top: 40px; width: 1240px; border-radius: 18px; overflow: hidden;
        box-shadow: 0 30px 80px rgb(20 40 30 / 0.28); border: 10px solid #1d2420; }
      .laptop img { display: block; width: 100%; }
      .phone { position: absolute; right: 0; top: 0; width: 360px; border-radius: 46px; overflow: hidden;
        box-shadow: 0 30px 70px rgb(60 20 40 / 0.35); border: 10px solid #1d2420; background: #1d2420; }
      .phone img { display: block; width: 100%; border-radius: 36px; }
    </style>
    <div class="stage">
      <div class="laptop"><img src="${dataUrl("plan")}"></div>
      <div class="phone"><img src="${dataUrl("recipe")}"></div>
    </div>`)
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())))
  await page.screenshot({ path: imagePath("hero") })
  await page.close()
})
