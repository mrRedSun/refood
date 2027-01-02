// A Household's own figures for a food: kept for it alone, refused when 100 g cannot hold them, and
// counted in its plan's totals before the reference list (#178).
import { assert, describe, layer } from "@effect/vitest"
import { CorrectedFood, foodSubject, referenceFoods, WeekView } from "@refood/domain"
import { Effect, Schema } from "effect"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { createRecipe, E2e, inHousehold, person, signedIn } from "./support/World.ts"

const week = "2027-01-11"
const beetroot = foodSubject({ name: "Beetroot" }, referenceFoods)

const rich = {
  key: beetroot.key,
  name: "Beetroot",
  figures: {
    per100g: { kcal: 290, proteinG: 20, fatG: 10, carbsG: 30 },
    gramsPerPiece: 150,
    gramsPerMl: null,
    negligible: false
  }
}

const corrections = (browser: Browser) =>
  Effect.flatMap(browser.request("GET", "/api/foods/corrections"), (page) => json(Schema.Array(CorrectedFood), page))

const correct = (browser: Browser, food: object) => browser.request("PUT", "/api/foods/corrections", { json: food })

const reset = (browser: Browser) =>
  browser.request("POST", "/api/foods/corrections/reset", { json: { key: beetroot.key } })

/** One serving of the beet salad, planned on Tuesday, as the plan counts it. */
const tuesday = (browser: Browser) =>
  Effect.gen(function* () {
    const page = yield* browser.request("GET", `/api/plans/${week}`)
    const view = yield* json(WeekView, page)
    const day = view.days[1]
    assert.isDefined(day)
    return Math.round(day.totals.kcal)
  })

const planSalad = (browser: Browser) =>
  Effect.gen(function* () {
    const salad = yield* createRecipe(browser, "Beet salad")
    const planned = yield* browser.request("PUT", `/api/plans/${week}/slots`, {
      json: { _tag: "Add", day: 1, meal: "lunch", recipeId: salad.id, servings: 2 }
    })
    assert.strictEqual(planned.status, 200, planned.text)
  })

describe.skipIf(!hasTestDatabase)("a Household's corrections of a food, end to end", () => {
  layer(E2e.layer, { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("keeps them for the Household alone, counts them in its plan, and goes back on reset", () =>
      Effect.gen(function* () {
        const { browser: olena } = yield* inHousehold(person("Olena"), "Kovals")
        const { browser: iryna } = yield* inHousehold(person("Iryna"), "Shevchenky")
        yield* planSalad(olena)
        yield* planSalad(iryna)
        const usual = yield* tuesday(olena)

        const saved = yield* correct(olena, rich)
        assert.strictEqual(saved.status, 200, saved.text)
        assert.deepStrictEqual(
          (yield* corrections(olena)).map((food) => [food.key, food.figures.per100g.kcal]),
          [[beetroot.key, 290]]
        )
        // 200 g of beetroot a serving, at 290 kcal in 100 g, and the dill beside it.
        assert.isAtLeast(yield* tuesday(olena), 580)
        assert.isBelow(yield* tuesday(olena), 600)
        assert.deepStrictEqual(yield* corrections(iryna), [])
        assert.strictEqual(yield* tuesday(iryna), usual)

        const again = yield* correct(olena, {
          ...rich,
          figures: { ...rich.figures, per100g: { kcal: 145, proteinG: 10, fatG: 5, carbsG: 15 } }
        })
        assert.strictEqual(again.status, 200, again.text)
        assert.deepStrictEqual(
          (yield* corrections(olena)).map((food) => food.figures.per100g.kcal),
          [145]
        )

        assert.strictEqual((yield* reset(olena)).status, 200)
        assert.deepStrictEqual(yield* corrections(olena), [])
        assert.strictEqual(yield* tuesday(olena), usual)
      })
    )

    it.effect("refuses figures 100 g cannot hold, or whose energy does not add up, and keeps nothing", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const impossible = yield* correct(browser, {
          ...rich,
          figures: { ...rich.figures, per100g: { kcal: 950, proteinG: 0, fatG: 100, carbsG: 0 } }
        })
        assert.strictEqual(impossible.status, 400, impossible.text)
        const mismatch = yield* correct(browser, {
          ...rich,
          figures: { ...rich.figures, per100g: { kcal: 40, proteinG: 30, fatG: 20, carbsG: 30 } }
        })
        assert.strictEqual(mismatch.status, 400, mismatch.text)
        assert.include(mismatch.text, "energyMismatch")
        assert.deepStrictEqual(yield* corrections(browser), [])
      })
    )

    it.effect("refuses someone signed out or without a Household", () =>
      Effect.gen(function* () {
        const app = yield* E2e
        const nobody = app.browser()
        assert.strictEqual((yield* nobody.request("GET", "/api/foods/corrections")).status, 401)
        assert.strictEqual((yield* correct(nobody, rich)).status, 401)
        const { browser: alone } = yield* signedIn(person("Petro"))
        assert.include((yield* correct(alone, rich)).text, "HouseholdRequired")
        assert.include((yield* reset(alone)).text, "HouseholdRequired")
      })
    )
  })
})
