// @vitest-environment happy-dom
import { screen, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { type CorrectedFood, FoodFiguresRefused, foodSubject, referenceFoods } from "@refood/domain"
import { Effect } from "effect"
import { describe, expect, it, vi } from "vitest"
import { fakeApi, renderApp } from "./harness.tsx"
import { recipeIds } from "./kitchen.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const sugar = foodSubject({ name: "sugar" }, referenceFoods).key

/** The Syrnyky page with its sugar line opened, and the figures sheet on it. */
const openSugar = async () => {
  const user = userEvent.setup()
  await user.click(await screen.findByRole("button", { name: /sugar/u }))
  await user.click(screen.getByRole("button", { name: "Correct these figures" }))
  return { user, sheet: await screen.findByRole("dialog", { name: "Figures for sugar" }) }
}

describe("a Household's own figures for a food", () => {
  it("are given from an ingredient's detail, starting from the figures it is counted with", async () => {
    let kept: readonly CorrectedFood[] = []
    const correctFood = vi.fn((food: CorrectedFood) =>
      Effect.sync(() => {
        kept = [food]
      })
    )
    renderApp(`/recipes/${recipeIds.syrnyky}`, {
      api: fakeApi({ correctFood, foodCorrections: Effect.suspend(() => Effect.succeed(kept)) })
    })
    const { user, sheet } = await openSugar()
    const kcal = within(sheet).getByRole("textbox", { name: "Calories in 100 g, kcal" })
    // Sugar is on the reference list, so the sheet starts from its figures.
    expect(kcal.getAttribute("value") ?? "").not.toBe("")
    expect(within(sheet).queryByRole("button", { name: "Use the usual figures" })).toBeNull()
    await user.clear(kcal)
    await user.type(kcal, "380")
    for (const [name, value] of [
      ["Protein in 100 g, g", "0"],
      ["Fat in 100 g, g", "0"],
      ["Carbohydrates in 100 g, g", "95,5"]
    ] as const) {
      const field = within(sheet).getByRole("textbox", { name })
      await user.clear(field)
      await user.type(field, value)
    }
    await user.click(within(sheet).getByRole("button", { name: "Save figures" }))

    expect(correctFood).toHaveBeenCalledTimes(1)
    expect(correctFood.mock.calls[0]?.[0]).toMatchObject({
      key: sugar,
      name: "sugar",
      figures: { per100g: { kcal: 380, proteinG: 0, fatG: 0, carbsG: 95.5 }, negligible: false }
    })
    expect(await screen.findByText("Figures saved for your household")).toBeTruthy()
    expect(screen.queryByRole("dialog", { name: "Figures for sugar" })).toBeNull()
    expect(await screen.findByText("Figures: your household’s own")).toBeTruthy()
  })

  it("say why they are not kept, and keep the sheet open", async () => {
    const correctFood = vi.fn(() => Effect.fail(new FoodFiguresRefused({ reason: "energyMismatch" })))
    renderApp(`/recipes/${recipeIds.syrnyky}`, { api: fakeApi({ correctFood }) })
    const { user, sheet } = await openSugar()
    await user.click(within(sheet).getByRole("button", { name: "Save figures" }))

    expect((await within(sheet).findByRole("alert")).textContent).toBe(
      "The calories don’t match the protein, fat and carbohydrates. Check the numbers."
    )
    expect(screen.getByRole("dialog", { name: "Figures for sugar" })).toBeTruthy()
  })

  it("go back to the usual figures", async () => {
    let kept: readonly CorrectedFood[] = [
      {
        key: sugar,
        name: "sugar",
        figures: {
          per100g: { kcal: 380, proteinG: 0, fatG: 0, carbsG: 95 },
          gramsPerPiece: null,
          gramsPerMl: null,
          negligible: false
        }
      }
    ]
    const resetFood = vi.fn(() =>
      Effect.sync(() => {
        kept = []
      })
    )
    renderApp(`/recipes/${recipeIds.syrnyky}`, {
      api: fakeApi({ resetFood, foodCorrections: Effect.suspend(() => Effect.succeed(kept)) })
    })
    const { user, sheet } = await openSugar()
    await user.click(within(sheet).getByRole("button", { name: "Use the usual figures" }))

    expect(resetFood).toHaveBeenCalledWith(sugar)
    expect(await screen.findByText("Back to the usual figures")).toBeTruthy()
  })
})
