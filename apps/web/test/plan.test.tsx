// @vitest-environment happy-dom
import { AgentCheckpointId, CartDiff, ItemMatch, MealSlot, ShoppingListItemId, SilpoCartRefused } from "@refood/domain"
import { screen, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import type { WebApiShape } from "../src/api/WebApi.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { planIds, planKitchen, shoppingList, weekView } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const checkpointId = Schema.decodeUnknownSync(AgentCheckpointId)(planIds.checkpoint)
const undone = vi.fn(() => Effect.succeed({ undoCheckpointId: checkpointId, cart: Option.none() }))
const path = "/plan?week=2027-01-04"

describe("the weekly plan", () => {
  it("adds a Recipe to a meal and undoes it from the notice", async () => {
    const user = userEvent.setup()
    const putSlots = vi.fn<WebApiShape["putSlots"]>(() => Effect.succeed({ checkpointId }))
    renderApp(path, { api: fakeApi({ putSlots, undo: undone }), kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: "Add Dinner on Monday, January 4" }))
    const sheet = await screen.findByRole("dialog")
    await user.click(within(sheet).getByRole("button", { name: "Borshch" }))
    expect(putSlots.mock.calls[0]?.[1]).toMatchObject({ _tag: "Add", day: 0, meal: "dinner", servings: 4 })
    await user.click(await screen.findByRole("button", { name: "Undo" }))
    expect(undone).toHaveBeenCalledWith(checkpointId)
    expect(await screen.findByText("Undone")).toBeDefined()
  })

  it("shows calories per person, and no household targets while nothing can set one", async () => {
    const week: WebApiShape["week"] = (weekStart) => Effect.succeed(weekView(weekStart, { planned: true }))
    renderApp(path, { api: fakeApi({ week }), kitchen: planKitchen() })
    expect((await screen.findAllByText("640 kcal per person")).length).toBeGreaterThan(0)
    expect(screen.queryByText(/target/iu)).toBeNull()
  })

  const planned: WebApiShape["week"] = (weekStart) => Effect.succeed(weekView(weekStart, { planned: true }))
  const dishMenu = "Change Dinner on Monday, January 4: Borshch"

  it("takes a dish off the plan from its menu, at the version read", async () => {
    const user = userEvent.setup()
    const removeSlot = vi.fn<WebApiShape["removeSlot"]>(() => Effect.succeed({ checkpointId }))
    renderApp(path, { api: fakeApi({ week: planned, removeSlot, undo: undone }), kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: dishMenu }))
    await user.click(screen.getByRole("menuitem", { name: "Take off the plan" }))
    expect(removeSlot).toHaveBeenCalledWith("2027-01-04", planIds.slot, 1)
    expect(await screen.findByRole("button", { name: "Undo" })).toBeDefined()
  })

  it.each([
    ["Servings", "6 servings", { day: 0, meal: "dinner", servings: 6 }],
    ["Move", "Move to Lunch on Wednesday, January 6", { day: 2, meal: "lunch", servings: 4 }]
  ])("changes a dish by %s in one more tap", async (entry, choice, changed) => {
    const user = userEvent.setup()
    const putSlots = vi.fn<WebApiShape["putSlots"]>(() => Effect.succeed({ checkpointId }))
    renderApp(path, { api: fakeApi({ week: planned, putSlots }), kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: dishMenu }))
    await user.click(screen.getByRole("menuitem", { name: entry }))
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: choice }))
    expect(putSlots.mock.calls[0]?.[1]).toMatchObject({ _tag: "Update", slotId: planIds.slot, version: 1, ...changed })
  })

  const olena = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5a01"
  const taras = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5a02"
  const people = [
    { memberId: olena, displayName: "Olena" },
    { memberId: taras, displayName: "Taras" }
  ]
  /** Monday's dinner with Borshch for everyone and a second dish, for Olena only when `split`. */
  const twoDishes =
    (split: boolean): WebApiShape["week"] =>
    (weekStart) => {
      const view = weekView(weekStart, { planned: true, people })
      const [borshch] = view.slots
      if (borshch === undefined) throw new Error("the fixture plans a dish")
      const other = Schema.decodeUnknownSync(MealSlot)({
        ...Schema.encodeSync(MealSlot)(borshch.slot),
        id: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5a09",
        recipeId: null,
        servings: 1,
        eatenBy: split ? { _tag: "Members", memberIds: [olena] } : { _tag: "Everyone" }
      })
      return Effect.succeed({ ...view, slots: [borshch, { slot: other, macros: Option.none() }] })
    }

  it("gives a dish to one Member, asking once whether it is instead of the shared one", async () => {
    const user = userEvent.setup()
    const putSlots = vi.fn<WebApiShape["putSlots"]>(() => Effect.succeed({ checkpointId }))
    renderApp(path, { api: fakeApi({ week: twoDishes(false), putSlots }), kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: dishMenu }))
    await user.click(screen.getByRole("menuitem", { name: "For whom" }))
    const dialog = within(await screen.findByRole("dialog"))
    await user.click(dialog.getByRole("button", { name: "Taras" }))
    await user.click(dialog.getByRole("button", { name: "Save" }))
    expect(dialog.getByText(/instead of .* for Taras, or as well/iu)).toBeDefined()
    await user.click(dialog.getByRole("button", { name: /^Instead of/u }))
    expect(putSlots.mock.calls[0]?.[1]).toMatchObject({
      _tag: "Update",
      slotId: planIds.slot,
      eatenBy: { _tag: "Members", memberIds: [taras] },
      shared: "instead"
    })
  })

  it("marks a dish that is not for everyone, and shows one Member's week", async () => {
    const user = userEvent.setup()
    const { router } = renderApp(path, { api: fakeApi({ week: twoDishes(true) }), kitchen: planKitchen() })
    expect(await screen.findByRole("img", { name: "For Olena" })).toBeDefined()
    await user.click(within(screen.getByRole("group", { name: "Whose week" })).getByRole("button", { name: "Taras" }))
    expect(router.state.location.search).toMatchObject({ for: taras })
    expect(screen.queryByRole("img", { name: "For Olena" })).toBeNull()
    expect(screen.getByRole("button", { name: dishMenu })).toBeDefined()
  })

  it("offers the three ways to start an empty week, and copies the last one", async () => {
    const user = userEvent.setup()
    const copyWeek = vi.fn<WebApiShape["copyWeek"]>(() => Effect.succeed({ checkpointId, skipped: [] }))
    renderApp(path, { api: fakeApi({ copyWeek }), kitchen: planKitchen() })
    expect(await screen.findByRole("button", { name: "Add a dish" })).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Copy last week" }))
    expect(copyWeek).toHaveBeenCalledWith("2026-12-28", "2027-01-04")
  })

  it("asks the chef to plan an empty week with the request already written", async () => {
    const user = userEvent.setup()
    const { router } = renderApp(path, { kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: "Ask the chef to plan it" }))
    const field = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message to the chef" })
    expect(field.value).toMatch(/^Plan our meals for Jan 4/u)
    expect(router.state.location.pathname).toBe("/chat")
  })

  it("opens a dish's Recipe at the planned servings, and goes back to the same week", async () => {
    const user = userEvent.setup()
    const week: WebApiShape["week"] = (weekStart) => Effect.succeed(weekView(weekStart, { planned: true, servings: 6 }))
    const { router } = renderApp(path, { api: fakeApi({ week }), kitchen: planKitchen() })
    const dish = await screen.findByRole("link", { name: "Open Borshch, Dinner on Monday, January 4" })
    expect(dish.getAttribute("href")).toBe(`/recipes/${planIds.recipe}?servings=6&plan=2027-01-04`)
    await user.click(dish)
    // The page is up once its own controls are; the plan behind it says "6 servings" too.
    expect(await screen.findByRole("button", { name: "Add to plan" })).toBeDefined()
    expect(screen.getByText("6 servings")).toBeDefined()
    expect(router.state.location.pathname).toBe(`/recipes/${planIds.recipe}`)
    await user.click(screen.getByRole("button", { name: "Plan" }))
    expect(await screen.findByRole("link", { name: "Open Borshch, Dinner on Monday, January 4" })).toBeDefined()
    expect(router.state.location.href).toBe(path)
  })

  it("cooks at the planned servings, and leaves for the page that still leads back to the week", async () => {
    const user = userEvent.setup()
    const { router } = renderApp(`/recipes/${planIds.recipe}?servings=6&plan=2026-12-28`, { kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: "Start cooking" }))
    await screen.findByRole("button", { name: "Minimise" })
    expect(router.state.location.search).toMatchObject({ servings: 6, plan: "2026-12-28" })
    await user.click(screen.getByRole("button", { name: "Minimise" }))
    await screen.findByRole("button", { name: "Continue" })
    expect(router.state.location.pathname).toBe(`/recipes/${planIds.recipe}`)
    expect(router.state.location.search).toMatchObject({ servings: 6, plan: "2026-12-28" })
  })

  it("finds the way back to the week from a page opened by its address", async () => {
    const user = userEvent.setup()
    const { router } = renderApp(`/recipes/${planIds.recipe}?servings=6&plan=2027-01-04`, { kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: "Plan" }))
    expect(router.state.location.href).toBe(path)
  })

  it.each([
    ["without a Recipe", null, "No recipe chosen"],
    ["whose Recipe is gone", planIds.list, "Recipe no longer available"]
  ])("offers another dish, not a page, for a meal %s", async (_case, recipeId, title) => {
    const user = userEvent.setup()
    const week: WebApiShape["week"] = (weekStart) => Effect.succeed(weekView(weekStart, { planned: true, recipeId }))
    renderApp(path, { api: fakeApi({ week }), kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: "Choose a dish for Dinner on Monday, January 4" }))
    expect(within(await screen.findByRole("dialog")).getByText(title)).toBeDefined()
    expect(screen.queryByRole("link", { name: /^Open /u })).toBeNull()
  })

  it("copies the week into a later one", async () => {
    const user = userEvent.setup()
    const copyWeek = vi.fn<WebApiShape["copyWeek"]>(() => Effect.succeed({ checkpointId, skipped: [] }))
    const { router } = renderApp(path, { api: fakeApi({ copyWeek }), kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: "More actions for the week" }))
    await user.click(screen.getByRole("menuitem", { name: "Copy week" }))
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Jan 11/u }))
    expect(copyWeek).toHaveBeenCalledWith("2027-01-04", "2027-01-11")
    expect(await screen.findByText("Week copied")).toBeDefined()
    expect(router.state.location.search).toEqual({ week: "2027-01-11" })
  })
})

describe("shopping", () => {
  const view = `${path}&view=shopping`

  it("generates a list, ticks a line at once, and fills the cart with an Undo", async () => {
    const user = userEvent.setup()
    // What the api holds: the list is read again after an Undo.
    let held = Option.none<ReturnType<typeof shoppingList>>()
    const generateList = vi.fn(() =>
      Effect.sync(() => {
        held = Option.some(shoppingList())
        return { checkpointId, list: shoppingList(), missingRecipes: [] }
      })
    )
    const patchItem = vi.fn<WebApiShape["patchItem"]>((_id, _item, patch) =>
      Effect.succeed({ checkpointId, list: shoppingList(patch.checked, patch.version + 1) })
    )
    const matches = Schema.decodeUnknownSync(Schema.Array(ItemMatch))([
      {
        itemId: planIds.milk,
        candidates: [{ productId: "plain", title: "Plain milk", price: 42, unit: "l", inStock: true }],
        suggestion: { productId: "plain", quantity: 1, substituted: false }
      }
    ])
    const changed = Schema.decodeUnknownSync(CartDiff)([{ productId: "plain", from: 0, to: 1 }])
    const syncCart = vi.fn<WebApiShape["syncCart"]>(() =>
      Effect.succeed({ checkpointId: Option.some(checkpointId), changed, notApplied: [], verified: true })
    )
    renderApp(view, {
      api: fakeApi({
        currentList: Effect.sync(() => held),
        generateList,
        patchItem,
        matchList: () => Effect.succeed(matches),
        syncCart,
        undo: undone
      })
    })

    await user.click(await screen.findByRole("button", { name: "Generate from week" }))
    const milk = await screen.findByRole("checkbox", { name: /Milk/ })
    await user.click(milk)
    await user.click(milk)
    expect(patchItem.mock.calls.map((call) => call[2])).toEqual([
      { version: 1, checked: true },
      { version: 2, checked: false }
    ])

    await user.click(screen.getByRole("button", { name: "Sync to Silpo cart" }))
    expect(syncCart).toHaveBeenCalledWith(planIds.list, 3, [{ itemId: planIds.milk, productId: "plain", quantity: 1 }])
    expect(await screen.findByRole("heading", { name: "Silpo cart: +1" })).toBeDefined()
    expect(screen.getByText(/Plain milk · UAH.42\.00 \/ l · × 1/)).toBeDefined()
    const card = screen.getByRole("heading", { name: "Silpo cart: +1" }).closest("section")
    if (card === null) throw new Error("no card")
    await user.click(within(card).getByRole("button", { name: "Undo" }))
    expect(await within(card).findByText("Undone")).toBeDefined()
    expect(screen.getByRole("link", { name: "Open Silpo" }).getAttribute("href")).toBe("https://silpo.ua/")
  })

  it("writes a weighed product's quantity in kilograms, before and after a sync", async () => {
    const user = userEvent.setup()
    const matches = Schema.decodeUnknownSync(Schema.Array(ItemMatch))([
      {
        itemId: planIds.milk,
        candidates: [{ productId: "carrot", title: "Морква", price: 29, unit: "kg", inStock: true, weighted: true }],
        suggestion: { productId: "carrot", quantity: 0.4, substituted: false }
      }
    ])
    const changed = Schema.decodeUnknownSync(CartDiff)([{ productId: "carrot", from: 0.4, to: 0.9 }])
    const api = fakeApi({
      currentList: Effect.succeed(Option.some(shoppingList())),
      matchList: () => Effect.succeed(matches),
      syncCart: () =>
        Effect.succeed({ checkpointId: Option.some(checkpointId), changed, notApplied: [], verified: true })
    })
    renderApp(view, { api })
    await user.click(await screen.findByRole("button", { name: "Find products" }))
    expect(await screen.findByText("0.4 kg")).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Sync to Silpo cart" }))
    expect(await screen.findByText(/Quantity 0\.4\skg to 0\.9\skg/u)).toBeDefined()
  })

  it("says once that prices are for the next possible delivery when the cart's slot has passed", async () => {
    const user = userEvent.setup()
    const passed = Schema.decodeUnknownSync(Schema.Array(ItemMatch))(
      [planIds.milk, planIds.slot].map((itemId) => ({
        itemId,
        candidates: [{ productId: "plain", title: "Plain milk", price: 42, unit: "l", inStock: true }],
        suggestion: null,
        slotPassed: true
      }))
    )
    const list = shoppingList()
    const second = list.items.map((item) => ({ ...item, id: ShoppingListItemId.make(planIds.slot), name: "Flour" }))
    const twoLines = { ...list, items: [...list.items, ...second] }
    const api = fakeApi({
      currentList: Effect.succeed(Option.some(twoLines)),
      matchList: () => Effect.succeed(passed)
    })
    renderApp(view, { api })
    await user.click(await screen.findByRole("button", { name: "Find products" }))
    expect(await screen.findAllByText(/prices and stock are for the next possible delivery/)).toHaveLength(1)
  })

  it("says how many chosen products have no price, and counts only the others", async () => {
    const user = userEvent.setup()
    const lines = [
      [planIds.milk, "Milk", 42],
      [planIds.slot, "Flour", 38.5],
      [planIds.plan, "Saffron", 0]
    ] as const
    const priced = Schema.decodeUnknownSync(Schema.Array(ItemMatch))(
      lines.map(([itemId, title, price]) => ({
        itemId,
        candidates: [{ productId: title.toLowerCase(), title, price, unit: "pcs", inStock: true }],
        suggestion: { productId: title.toLowerCase(), quantity: 1, substituted: false }
      }))
    )
    const list = shoppingList()
    const [milk] = list.items
    if (milk === undefined) throw new Error("no line")
    const items = lines.map(([id, name]) => ({ ...milk, id: ShoppingListItemId.make(id), name }))
    renderApp(view, {
      api: fakeApi({
        currentList: Effect.succeed(Option.some({ ...list, items })),
        matchList: () => Effect.succeed(priced)
      })
    })
    await user.click(await screen.findByRole("button", { name: "Find products" }))

    expect(await screen.findByText(/About UAH.80\.50/u)).toBeDefined()
    expect(screen.getByText("1 product has no price from Silpo and isn’t counted")).toBeDefined()
  })

  it("adds nothing to the total when every price is known", async () => {
    const user = userEvent.setup()
    const priced = Schema.decodeUnknownSync(Schema.Array(ItemMatch))([
      {
        itemId: planIds.milk,
        candidates: [{ productId: "plain", title: "Plain milk", price: 42, unit: "l", inStock: true }],
        suggestion: { productId: "plain", quantity: 1, substituted: false }
      }
    ])
    renderApp(view, {
      api: fakeApi({
        currentList: Effect.succeed(Option.some(shoppingList())),
        matchList: () => Effect.succeed(priced)
      })
    })
    await user.click(await screen.findByRole("button", { name: "Find products" }))

    expect(await screen.findByText(/About UAH.42\.00/u)).toBeDefined()
    expect(screen.queryByText(/no price from Silpo/u)).toBeNull()
  })

  it("reviews what was bought and adds what is kept to the Pantry", async () => {
    const user = userEvent.setup()
    const base = shoppingList(true, 4)
    const milk = base.items[0]
    if (milk === undefined) throw new Error("no line")
    const salt = { ...milk, id: ShoppingListItemId.make(planIds.slot), name: "Salt", amount: Option.none() }
    const list = { ...base, items: [milk, salt] }
    const addBought = vi.fn<WebApiShape["addBought"]>(() =>
      Effect.succeed({
        checkpointId,
        list: {
          ...list,
          version: list.version,
          items: list.items.map((item) => ({ ...item, addedToPantry: true as const }))
        }
      })
    )
    renderApp(view, { api: fakeApi({ currentList: Effect.succeed(Option.some(list)), addBought }) })

    await user.click(await screen.findByRole("button", { name: "Add bought to Pantry" }))
    const sheet = await screen.findByRole("dialog")
    const amount = await within(sheet).findByRole("textbox", { name: "Amount of Milk" })
    await user.clear(amount)
    expect(within(sheet).getByRole<HTMLButtonElement>("button", { name: "Add to Pantry" }).disabled).toBe(true)
    await user.type(amount, "900")
    await user.click(within(sheet).getByRole("checkbox", { name: /Salt/ }))
    await user.selectOptions(within(sheet).getByRole("combobox", { name: "Place for Milk" }), "fridge")
    await user.click(within(sheet).getByRole("button", { name: "Add to Pantry" }))

    expect(addBought).toHaveBeenCalledWith(planIds.list, {
      version: 4,
      lines: [
        { itemId: planIds.milk, place: "fridge", stock: { _tag: "Measured", amount: { quantity: 900, unit: "ml" } } }
      ]
    })
    expect(await screen.findByText("Added to the Pantry")).toBeDefined()
    // Every line has gone in, so there is nothing left to add.
    expect(screen.queryByRole("button", { name: "Add bought to Pantry" })).toBeNull()
  })

  it("takes a hint with one tap, which ticks the line", async () => {
    const user = userEvent.setup()
    const base = shoppingList()
    const list = {
      ...base,
      items: base.items.map((item) => ({
        ...item,
        home: { _tag: "Maybe" as const, name: "oat milk", amount: Option.none(), accepted: false }
      }))
    }
    const patchItem = vi.fn<WebApiShape["patchItem"]>(() => Effect.succeed({ checkpointId, list }))
    renderApp(view, { api: fakeApi({ currentList: Effect.succeed(Option.some(list)), patchItem }) })
    await user.click(await screen.findByRole("button", { name: /Maybe at home: oat milk.*Use it/ }))
    expect(patchItem.mock.calls.map((call) => call[2])).toEqual([{ version: 1, acceptHint: true }])
  })

  it("asks the Member to connect Silpo", async () => {
    const user = userEvent.setup()
    const api = fakeApi({
      currentList: Effect.succeed(Option.some(shoppingList())),
      matchList: () => Effect.fail(new SilpoCartRefused({ reason: "NotConnected" }))
    })
    renderApp(view, { api })
    await user.click(await screen.findByRole("button", { name: "Find products" }))
    expect(await screen.findByRole("button", { name: "Connect Silpo" })).toBeDefined()
  })

  it("guides the Member to start a cart in Silpo when none is active", async () => {
    const user = userEvent.setup()
    const api = fakeApi({
      currentList: Effect.succeed(Option.some(shoppingList())),
      matchList: () => Effect.fail(new SilpoCartRefused({ reason: "NoActiveCart" }))
    })
    renderApp(view, { api })
    await user.click(await screen.findByRole("button", { name: "Find products" }))
    expect(await screen.findByText(/start a cart first/i)).toBeDefined()
  })
})
