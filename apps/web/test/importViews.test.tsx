// @vitest-environment happy-dom
import { ImportStage } from "@refood/domain"
import { screen, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ImportGone, ImportsBusy, type RecipeApiShape } from "../src/features/recipes/api/RecipeApi.ts"
import { memoryStore, renderApp } from "./harness.tsx"
import { fakeKitchen, recipeIds, type FakeKitchen } from "./kitchen.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const open = (kitchen: FakeKitchen, path = `/recipes?job=${recipeIds.job}`) => {
  renderApp(path, { kitchen: fakeKitchen(kitchen) })
  return userEvent.setup()
}

/** A job that reports `stage` and stops there. */
const reporting =
  (stage: ImportStage): RecipeApiShape["followImport"] =>
  (_id, onProgress) =>
    Effect.sync(() => {
      onProgress({ stage, recipeId: Option.none() })
    })

const needsServings = ImportStage.cases.NeedsInput.make({ ask: "enterServings" })
const sheet = () => screen.findByRole("dialog", { name: "Add a recipe" })

describe("an import that needs something", () => {
  it("takes the number of servings and follows the job to its Recipe", async () => {
    let answered = false
    const supplyServings = vi.fn<RecipeApiShape["supplyServings"]>(() =>
      Effect.sync(() => {
        answered = true
        return { stage: ImportStage.cases.Grounding.make({}), recipeId: Option.none() }
      })
    )
    const followImport: RecipeApiShape["followImport"] = (_id, onProgress) =>
      Effect.sync(() => {
        onProgress(
          answered
            ? { stage: ImportStage.cases.Completed.make({}), recipeId: Option.some(recipeIds.syrnyky) }
            : { stage: needsServings, recipeId: Option.none() }
        )
      })
    const user = open({ recipes: { followImport, supplyServings } })
    const dialog = await sheet()
    await user.click(await within(dialog).findByRole("button", { name: "More servings" }))
    await user.click(within(dialog).getByRole("button", { name: "Save the recipe" }))
    expect(supplyServings).toHaveBeenCalledWith(recipeIds.job, 3)
    expect(await within(dialog).findByRole("button", { name: "Open recipe" })).toBeDefined()
  })

  it("says that a finished import saved no Recipe", async () => {
    open({ recipes: { followImport: reporting(ImportStage.cases.Completed.make({})) } })
    const dialog = await sheet()
    expect(
      await within(dialog).findByText("No Recipe was saved from it. If it isn't in Recipes, import it again.")
    ).toBeDefined()
    expect(within(dialog).getByText("Import finished")).toBeDefined()
    expect(within(dialog).queryByText("Your recipe is ready")).toBeNull()
    expect(within(dialog).queryByRole("button", { name: "Open recipe" })).toBeNull()
  })

  it("offers another import when the job is gone", async () => {
    open({ recipes: { followImport: () => Effect.fail(new ImportGone()) } })
    const dialog = await sheet()
    expect(await within(dialog).findByText("This import is no longer available.")).toBeDefined()
    expect(within(dialog).queryByRole("button", { name: "Reconnect" })).toBeNull()
    expect(within(dialog).getByRole("button", { name: "Import something else" })).toBeDefined()
  })

  it("keeps what was typed when too many imports are running", async () => {
    const user = open({ recipes: { startImport: () => Effect.fail(new ImportsBusy()) } }, "/recipes")
    await user.click(await screen.findByRole("button", { name: "Add recipe" }))
    const dialog = await sheet()
    const link = within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Link to a recipe page" })
    await user.type(link, "https://example.org/r")
    await user.click(within(dialog).getByRole("button", { name: "Import" }))
    expect(
      await within(dialog).findByText("Several imports are already running. Try again in a few minutes.")
    ).toBeDefined()
    expect(within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Link to a recipe page" }).value).toBe(
      "https://example.org/r"
    )
  })

  it.each([
    ["en", 240, "The video is too long. It can be up to 4 min."],
    ["uk", 90, "Відео задовге. Можна щонайбільше 1 хв 30 с."]
  ] as const)("says how long a video may be, in %s", async (locale, maxVideoSeconds, line) => {
    const failed = ImportStage.cases.Failed.make({ reason: "tooLong", maxVideoSeconds })
    renderApp(`/recipes?job=${recipeIds.job}`, {
      kitchen: fakeKitchen({ recipes: { followImport: reporting(failed) } }),
      store: memoryStore(JSON.stringify({ locale })).store
    })
    expect(await screen.findByText(line)).toBeDefined()
  })

  it("leaves the limit out when an older server does not name it", async () => {
    open({ recipes: { followImport: reporting(ImportStage.cases.Failed.make({ reason: "tooLong" })) } })
    expect(await screen.findByText("The video is too long.")).toBeDefined()
  })
})
