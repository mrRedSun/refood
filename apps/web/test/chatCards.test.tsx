// @vitest-environment happy-dom
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { AgentCheckpointId, ChatHistoryMessage, ImportStage, RecipeId, ShoppingList } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { ImportGone, type RecipeApiShape } from "../src/features/recipes/api/RecipeApi.ts"
import { ids } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { fakeKitchen, recipeIds } from "./kitchen.ts"
import { planIds, recipes } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const cardId = (n: number) => `5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f7${String(n)}`

/** A saved reply holding these cards, as the api answers it. */
const replyWith = (...cards: readonly unknown[]): WebApiShape["messages"] => {
  const message = Schema.decodeUnknownSync(ChatHistoryMessage)({
    author: "agent",
    text: "Here.",
    at: "2027-01-04T09:02:00.000Z",
    holdsImported: false,
    photos: [],
    cards: cards.map((card, index) => ({ id: cardId(index), card }))
  })
  return () => Effect.succeed([message])
}

const open = (
  cards: readonly unknown[],
  api: Partial<WebApiShape> = {},
  recipeApi: Partial<RecipeApiShape> = {},
  path = `/chat?thread=${planIds.thread}`
) =>
  renderApp(path, {
    api: fakeApi({ messages: replyWith(...cards), ...api }),
    kitchen: fakeKitchen({ recipes: recipeApi })
  })

const card = (name: string) => screen.findByRole("region", { name })

const item = (id: string, name: string, checked = false) => ({
  id,
  name,
  amount: { quantity: 500, unit: "ml" },
  checked,
  source: "plan"
})

const listOf = (items: readonly unknown[], version = 1) =>
  Schema.decodeUnknownSync(ShoppingList)({
    id: planIds.list,
    householdId: ids.household,
    weeklyPlanId: planIds.plan,
    version,
    items
  })

describe("the meal prep card", () => {
  it("shows each dish with its days and place, and opens the meal prep itself", async () => {
    open([
      {
        _tag: "MealPrep",
        mealPrepId: planIds.plan,
        title: "Soup for the week",
        cookOn: "2027-01-10",
        dishes: [
          { name: "Lentil soup", finished: true, days: ["2027-01-11", "2027-01-12"], places: ["fridge"] },
          { name: "Stock", finished: false, days: [], places: ["freezer"] }
        ],
        handsOnMinutes: 40,
        totalMinutes: 95,
        archived: false
      }
    ])
    const prep = await card("Soup for the week")
    const [soup, stock] = within(prep).getAllByRole("listitem")
    expect(soup?.textContent).toMatch(/Lentil soup.*Jan 11.*Jan 12.*Fridge.*Cooked/u)
    expect(stock?.textContent).toMatch(/Extra, for no planned meal.*Freezer/u)
    expect(stock?.textContent).not.toContain("Cooked")
    expect(prep.textContent).toContain("40 min of it hands-on")
    expect(within(prep).getByRole("link", { name: "Open" }).getAttribute("href")).toBe(
      `/plan/meal-preps/${planIds.plan}`
    )
  })
})

describe("the recipe list card", () => {
  const summary = (n: number) => ({
    recipeId: `3c5e7a9b-1d2f-4b6c-8d0e-2f4a6b8c0d${String(10 + n)}`,
    title: `Dish ${String(n)}`,
    totalMinutes: 40,
    servings: 2,
    photo: null
  })

  it("shows the start of a long list, and the rest when asked", async () => {
    open([{ _tag: "RecipeList", recipes: Array.from({ length: 9 }, (_, n) => summary(n)) }])
    const list = await card("9 recipes")
    expect(within(list).getAllByRole("link")).toHaveLength(6)
    expect(
      within(list)
        .getByRole("link", { name: /Dish 0/ })
        .getAttribute("href")
    ).toContain("/recipes/3c5e")
    await userEvent.click(within(list).getByRole("button", { name: "Show all 9" }))
    expect(within(list).getAllByRole("link")).toHaveLength(9)
  })

  it("says so when there is nothing in it", async () => {
    open([{ _tag: "RecipeList", recipes: [] }])
    expect(await screen.findByText("No recipes to show.")).toBeDefined()
  })
})

describe("the week card", () => {
  const slot = (day: number, recipe: unknown) => ({ day, meal: "dinner", servings: 4, recipe })

  it("opens a dish's recipe and the plan of its week", async () => {
    open([
      {
        _tag: "WeeklyPlan",
        weekStart: "2027-01-04",
        slots: [slot(0, { recipeId: planIds.recipe, title: "Borshch" }), slot(1, null)]
      }
    ])
    const week = await card("Meals of the week")
    expect(
      within(week)
        .getByRole("link", { name: /Borshch/ })
        .getAttribute("href")
    ).toBe(`/recipes/${planIds.recipe}`)
    expect(within(week).getByRole("link", { name: "Open plan" }).getAttribute("href")).toContain("week=2027-01-04")
    // Seven days, and the row that folds Tuesday to Sunday where days are stacked.
    expect(within(week).getAllByRole("listitem")).toHaveLength(8)
    expect(within(week).getByRole("link", { name: /Tue – Sun/ }).textContent).toContain("Nothing planned")
  })

  it("says so when nothing is planned", async () => {
    open([{ _tag: "WeeklyPlan", weekStart: "2027-01-04", slots: [slot(1, null)] }])
    expect(await screen.findByText("Nothing planned this week yet.")).toBeDefined()
  })
})

describe("the shopping list card", () => {
  const items = [item(planIds.milk, "Milk")]
  const shown = { _tag: "ShoppingList", listId: planIds.list, items }

  it("ticks the same list the plan tab shows", async () => {
    const patchItem = vi.fn<WebApiShape["patchItem"]>(() =>
      Effect.succeed({
        list: listOf([item(planIds.milk, "Milk", true)], 2),
        checkpointId: AgentCheckpointId.make(planIds.checkpoint)
      })
    )
    let current = listOf(items)
    const { router } = open([shown], {
      currentList: Effect.sync(() => Option.some(current)),
      patchItem: (...args) =>
        patchItem(...args).pipe(
          Effect.tap(({ list }) =>
            Effect.sync(() => {
              current = list
            })
          )
        )
    })
    const user = userEvent.setup()
    const box = await within(await card("Shopping list")).findByRole<HTMLInputElement>("checkbox", { name: /Milk/ })
    await waitFor(() => {
      expect(box.disabled).toBe(false)
    })
    await user.click(box)
    expect(patchItem).toHaveBeenCalledWith(listOf(items).id, planIds.milk, { version: 1, checked: true })
    await user.click(screen.getByRole("link", { name: "Open list" }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/plan")
    })
    expect((await screen.findByRole<HTMLInputElement>("checkbox", { name: /Milk/ })).checked).toBe(true)
  })

  it("keeps what it carried, unticked by the Member, when another list took its place", async () => {
    open([shown])
    expect(await screen.findByText("This list has since been replaced.")).toBeDefined()
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Milk/ }).disabled).toBe(true)
  })

  it("offers to read again when the list cannot be read", async () => {
    open([shown], { currentList: Effect.fail(new ApiUnavailable({ cause: "offline" })) })
    const list = await card("Shopping list")
    expect(await within(list).findByRole("button", { name: "Try again" })).toBeDefined()
  })
})

describe("the Silpo cards", () => {
  it("show each product's package, price and whether it is in stock", async () => {
    open([
      {
        _tag: "Products",
        products: [
          { productId: "1", title: "Milk 2.5%", price: 42.5, unit: "900 ml", inStock: true },
          { productId: "2", title: "", price: 99, unit: "kg", weighted: true, inStock: false }
        ]
      }
    ])
    const products = await card("In Silpo")
    expect(within(products).getByText("900 ml")).toBeDefined()
    expect(within(products).getByText(/^UAH.42\.50$/)).toBeDefined()
    expect(within(products).getByText("A product without a name")).toBeDefined()
    expect(within(products).getByText(/Out of stock/)).toBeDefined()
    expect(products.querySelector("img")).toBeNull()
  })

  it("show several searches as one card with a part for each, its start first", async () => {
    const search = (query: string, count: number) => ({
      _tag: "Products" as const,
      query,
      products: Array.from({ length: count }, (_, index) => ({
        productId: `${query}-${String(index)}`,
        title: `${query} ${String(index + 1)}`,
        price: 40,
        unit: "pcs",
        inStock: true
      }))
    })
    open([search("milk", 6), search("eggs", 2)])
    const products = await card("In Silpo")
    expect(screen.getAllByRole("region", { name: "In Silpo" })).toHaveLength(1)
    expect(within(products).getByRole("heading", { name: "milk" })).toBeDefined()
    expect(within(products).getByRole("heading", { name: "eggs" })).toBeDefined()
    expect(within(products).getAllByRole("listitem")).toHaveLength(5)
    await userEvent.click(within(products).getByRole("button", { name: /Show all/ }))
    expect(within(products).getAllByRole("listitem")).toHaveLength(8)
  })

  it("give a cart quantity its unit", async () => {
    open([{ _tag: "CartChange", diff: [{ productId: "sku-1", title: "Apples", unit: "kg", from: 0, to: 0.4 }] }])
    const cart = await card("Changes in the Silpo cart")
    const [, apples] = within(cart).getAllByRole("row")
    expect(apples?.textContent).toBe("Apples0\u00a0kg0.4\u00a0kg")
  })

  it("name the changed products and never show an id", async () => {
    open([
      {
        _tag: "CartChange",
        diff: [
          { productId: "sku-1", title: "Milk 2.5%", from: 0, to: 2 },
          { productId: "sku-2", from: 1, to: 0 }
        ]
      }
    ])
    const cart = await card("Changes in the Silpo cart")
    const [, milk, unnamed] = within(cart).getAllByRole("row")
    expect(milk?.textContent).toBe("Milk 2.5%02")
    expect(unnamed?.textContent).toBe("A product Silpo gave no name for10")
    expect(document.body.textContent).not.toContain("sku-")
  })
})

describe("the kitchen note card", () => {
  it("shows the note as it was kept, folding a long one", async () => {
    const text = "No dill. ".repeat(60).trim()
    open([{ _tag: "KitchenNote", noteId: planIds.checkpoint, text }])
    const note = await card("Kitchen note")
    expect(within(note).getByText(text)).toBeDefined()
    await userEvent.click(within(note).getByRole("button", { name: "Show the whole note" }))
    expect(within(note).getByRole("button", { name: "Show fewer" }).getAttribute("aria-expanded")).toBe("true")
  })
})

describe("the Pantry card", () => {
  const measured = (quantity: number, unit: string) => ({ _tag: "Measured", amount: { quantity, unit } })
  const line = (name: string, stock: unknown, place = "fridge") => ({ name, place, stock })

  it("says what happened to each food, with the amount before and after", async () => {
    open([
      {
        _tag: "Pantry",
        shows: {
          _tag: "Changes",
          changes: [
            { _tag: "Added", after: line("Eggs", measured(10, "piece")) },
            { _tag: "Changed", before: line("Milk", measured(1000, "ml")), after: line("Milk", measured(500, "ml")) },
            { _tag: "Removed", before: line("Flour", measured(1500, "g")), shortBy: null }
          ]
        }
      }
    ])
    const pantry = await card("Pantry updated")
    const rows = within(pantry)
      .getAllByRole("listitem")
      .map((row) => row.textContent)
    expect(rows).toEqual(["EggsAdded10 pcs", "MilkUsed1 l → 500 ml", "FlourRemoved1.5 kg"])
  })

  it("lists what there is by place", async () => {
    open([
      {
        _tag: "Pantry",
        shows: { _tag: "Contents", items: [line("Salt", { _tag: "Staple", level: "low" }, "spices")] }
      }
    ])
    const pantry = await card("In the Pantry")
    expect(within(pantry).getByRole("heading", { name: "Spices" })).toBeDefined()
    expect(within(pantry).getByRole("listitem").textContent).toBe("SaltLow")
  })
})

describe("the import card", () => {
  const job = { _tag: "ImportJob", jobId: recipeIds.job }
  const stage = Schema.decodeUnknownSync(ImportStage)

  const following =
    (value: unknown, recipeId: Option.Option<RecipeId> = Option.none()): RecipeApiShape["followImport"] =>
    (_, onProgress) =>
      Effect.sync(() => {
        onProgress({ stage: stage(value), recipeId })
      }).pipe(Effect.andThen(Effect.never))

  it("shows where the job is", async () => {
    open([job], {}, { followImport: following({ _tag: "Extracting" }) })
    expect(await within(await card("Recipe import")).findByRole("link", { name: "See import progress" })).toBeDefined()
  })

  it("shows the recipe it made", async () => {
    const [made] = recipes
    open(
      [job],
      {},
      {
        followImport: following({ _tag: "Completed" }, Option.some(RecipeId.make(planIds.recipe))),
        get: () => (made === undefined ? Effect.never : Effect.succeed(made))
      }
    )
    expect(await screen.findByRole("link", { name: /Borshch/ })).toBeDefined()
  })

  it("says what went wrong, and that a gone job is gone", async () => {
    open([job], {}, { followImport: () => Effect.fail(new ImportGone()) })
    expect(await screen.findByText("This import is no longer kept.")).toBeDefined()
  })
})

describe("a suggestion's photo", () => {
  const page = "https://pixabay.com/photos/invented-11/"
  const suggestion = (license: "Pixabay" | "CC-BY") => ({
    _tag: "Suggestion",
    content: { title: "Green borscht", locale: "en", servings: 2, ingredients: [], steps: [] },
    photo: {
      mediaId: "8d7a1c52-19b7-4f0e-9a43-2d3b6c5e7f10",
      source: license === "Pixabay" ? "pixabay" : "openverse",
      license,
      author: "Invented Photographer",
      sourceUrl: page
    },
    savedAs: null
  })

  it("names Pixabay under the card, as a link to the photo's page", async () => {
    open([suggestion("Pixabay")])
    const shown = await screen.findByRole("article", { name: "Green borscht" })
    expect(within(shown).getByRole("link", { name: "Pixabay" }).getAttribute("href")).toBe(page)
    expect(within(shown).getByText("Photo by Invented Photographer")).toBeDefined()
  })

  it("keeps another source's credit on the Recipe's page", async () => {
    open([suggestion("CC-BY")])
    const shown = await screen.findByRole("article", { name: "Green borscht" })
    expect(within(shown).queryByText("Photo by Invented Photographer")).toBeNull()
  })
})
