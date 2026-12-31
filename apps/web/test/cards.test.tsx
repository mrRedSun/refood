// @vitest-environment happy-dom
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { AgentCheckpointId, ChatCardId, ChatMessage, ShoppingListItem, type ShoppingList } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import type { WebApiShape } from "../src/api/WebApi.ts"
import type { RecipeApiShape } from "../src/features/recipes/api/RecipeApi.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { fakeKitchen, recipeIds } from "./kitchen.ts"
import { planIds, shoppingList } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

/** A thread whose one reply carries `card`, as it is read back after a reload. */
const history = (card: unknown): WebApiShape["messages"] => {
  const message = Schema.decodeUnknownSync(Schema.toCodecJson(ChatMessage))({
    author: "agent",
    text: "Here.",
    at: "2026-12-30T10:00:00.000Z",
    holdsImported: false,
    cards: [{ id: ChatCardId.make("5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f70"), card }]
  })
  return () => Effect.succeed([message])
}

const open = (card: unknown, api: Partial<WebApiShape> = {}, recipes: Partial<RecipeApiShape> = {}) =>
  renderApp(`/chat?thread=${planIds.thread}`, {
    api: fakeApi({ messages: history(card), ...api }),
    kitchen: fakeKitchen({ recipes })
  })

const itemsOf = (list: ShoppingList) =>
  Schema.encodeSync(Schema.toCodecJson(Schema.Array(ShoppingListItem)))(list.items)

const region = (name: string) => screen.findByRole("region", { name })

describe("the chef's cards", () => {
  it("lists found recipes, each a link that can go on the week", async () => {
    open({
      _tag: "RecipeList",
      recipes: [{ recipeId: recipeIds.borshch, title: "Borshch", totalMinutes: 90, servings: 4, photo: null }]
    })
    const card = await region("Found 1 recipe")
    expect(within(card).getByRole("link", { name: "Borshch" })).toBeDefined()
    expect(within(card).getByText("1 h 30 min total · 4 servings")).toBeDefined()
    await userEvent.setup().click(within(card).getByRole("button", { name: "Add to plan" }))
    expect(await screen.findByRole("dialog", { name: "Add “Borshch” to the plan" })).toBeDefined()
  })

  it("draws the week day by day", async () => {
    open({
      _tag: "WeeklyPlan",
      weekStart: "2027-01-04",
      slots: [{ day: 0, meal: "dinner", servings: 2, recipe: { recipeId: recipeIds.borshch, title: "Borshch" } }]
    })
    const card = await screen.findByRole("region", { name: /^Plan for Jan\s4/u })
    expect(within(card).getByRole("link", { name: "Borshch" })).toBeDefined()
    expect(within(card).getAllByText("Nothing planned")).toHaveLength(6)
  })

  it("ticks the current shopping list in place", async () => {
    const list = shoppingList()
    const patchItem = vi.fn<WebApiShape["patchItem"]>(() =>
      Effect.succeed({
        list: shoppingList(true, 2),
        checkpointId: AgentCheckpointId.make(planIds.checkpoint)
      })
    )
    open(
      { _tag: "ShoppingList", listId: list.id, items: itemsOf(list) },
      { currentList: Effect.succeed(Option.some(list)), patchItem }
    )
    const card = await region("Shopping list")
    await userEvent.setup().click(await within(card).findByRole("checkbox"))
    expect(patchItem.mock.calls[0]?.[2]).toMatchObject({ checked: true, version: 1 })
    expect(await within(card).findByRole("heading", { name: "Ticked" })).toBeDefined()
  })

  it("only shows an older shopping list, and says so", async () => {
    const list = shoppingList()
    open({
      _tag: "ShoppingList",
      listId: list.id,
      items: itemsOf(list)
    })
    const card = await region("Shopping list")
    expect(await within(card).findByText(/older list/)).toBeDefined()
    expect(within(card).queryByRole("checkbox")).toBeNull()
  })

  it("shows Silpo products with price and stock", async () => {
    open({
      _tag: "Products",
      products: [{ productId: "milk", title: "Milk 2.5%", price: 42.5, unit: "pcs", inStock: false }]
    })
    const card = await region("Silpo products")
    expect(within(card).getByText("Milk 2.5%")).toBeDefined()
    expect(within(card).getByText(/42\.50/)).toBeDefined()
    expect(within(card).getByText("Out of stock")).toBeDefined()
  })

  it("names what changed in the cart", async () => {
    open({ _tag: "CartChange", diff: [{ productId: "milk", from: 0, to: 2, title: "Milk 2.5%" }] })
    const card = await region("Silpo cart")
    expect(within(card).getByText("Milk 2.5%")).toBeDefined()
    expect(within(card).getByText("Quantity 0 to 2")).toBeDefined()
  })

  it("shows a KitchenNote", async () => {
    open({ _tag: "KitchenNote", noteId: "9c1e3a5b-7d9f-4b2c-8e4a-6f8b0d2e4a6c", text: "No cilantro." })
    expect(within(await region("Kitchen note")).getByText("No cilantro.")).toBeDefined()
  })

  it("follows an import to the recipe it saved", async () => {
    const followImport: RecipeApiShape["followImport"] = (_, report) =>
      Effect.sync(() => {
        report({ stage: { _tag: "Completed" }, recipeId: Option.some(recipeIds.borshch) })
      })
    open({ _tag: "ImportJob", jobId: recipeIds.job }, {}, { followImport })
    const card = await region("Recipe import")
    await waitFor(() => {
      expect(within(card).getByRole("button", { name: "Open recipe" })).toBeDefined()
    })
  })
})
