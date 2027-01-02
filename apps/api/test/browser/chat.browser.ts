import { Stream } from "effect"
import { callsTool, says } from "../e2e/support/ScriptedModel.ts"
import { expect, inHousehold, person, test } from "./fixtures.ts"
import { expectUsable, press, screens } from "./layout.ts"

/** A `suggest_recipe` call that meets the chef's standard. */
const suggestion = {
  title: "Buttered beets",
  locale: "en",
  servings: 2,
  description: "Sweet beets glazed in butter.",
  prepMinutes: 5,
  cookMinutes: 20,
  totalMinutes: 25,
  equipment: ["saucepan, 2 l"],
  ingredients: [
    { name: "Beetroot", quantity: 400, unit: "g" },
    { name: "Butter", quantity: 20, unit: "g" }
  ],
  steps: [
    {
      title: "Glaze",
      text: "Cook the beetroot in the butter until tender.",
      minutes: 20,
      doneWhen: "A knife goes through easily.",
      uses: [
        { ingredient: "Beetroot", quantity: 400 },
        { ingredient: "Butter", quantity: 20 }
      ]
    }
  ],
  storage: "Keeps two days in the fridge."
}

for (const [screenName, viewport] of Object.entries(screens)) {
  test.describe(screenName, () => {
    test.use({ viewport, locale: "en-GB" })

    test("a chat turn saves a Recipe, and Undo takes it back", async ({ page, app }) => {
      await inHousehold(page, app, person(`Chat ${screenName}`))
      // The model suggests a Recipe, saves the card it was shown, then says so.
      const saveShown = Stream.suspend(() =>
        callsTool("save_suggestion", {
          cardId: /cardId \W*([0-9a-f-]{36})/u.exec(app.model.streamed.at(-1)?.prompt ?? "")?.[1]
        })
      )
      app.model.script(callsTool("suggest_recipe", suggestion), saveShown, says("Saved your beets."))

      await page.goto(`${app.origin}/chat`)
      const composer = page.getByLabel("Message to the chef")
      await expectUsable(page, composer)
      await composer.fill("Suggest something with beets and save it")
      await press(page.getByRole("button", { name: "Send" }))

      await expect(page.getByText("Saved your beets.")).toBeVisible()
      await expect(page.getByText("Buttered beets").first()).toBeVisible()
      const undo = page.getByRole("button", { name: "Undo" }).last()
      await expectUsable(page, undo)
      await press(undo)
      await expect(page.getByText("Undone").first()).toBeVisible()
      await expectUsable(page)

      const recipes = await page.request.get(`${app.origin}/api/recipes`)
      expect(await recipes.json()).toEqual([])
    })
  })
}
