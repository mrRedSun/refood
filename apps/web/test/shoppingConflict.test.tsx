// @vitest-environment happy-dom
import {
  AgentCheckpointId,
  AggregateVersion,
  PantryAmountTooLarge,
  PantryUnitNotConvertible,
  RevisionConflict,
  ShoppingListFull,
  type ItemPatch,
  ShoppingListItemId,
  type ShoppingList
} from "@refood/domain"
import { screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Duration, Effect, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { parkedTicksKey } from "../src/features/plan/offlineTicks.ts"
import { refusalText } from "../src/features/plan/useShoppingList.ts"
import { en } from "../src/i18n/en.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { planIds, shoppingList } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const path = "/plan?week=2027-01-04&view=shopping"
const checkpointId = AgentCheckpointId.make(planIds.checkpoint)

/** Milk and Flour, unticked, at `version`. */
const twoLines = (version: number): ShoppingList => {
  const list = shoppingList(false, version)
  const flour = list.items.map((item) => ({ ...item, id: ShoppingListItemId.make(planIds.slot), name: "Flour" }))
  return { ...list, items: [...list.items, ...flour] }
}

/** The api as the server has it: a write on an older version is refused, as `RevisionConflict`. */
const server = (
  start: ShoppingList,
  answersAfter: Duration.Input = "0 millis",
  overrides: Partial<WebApiShape> = {},
  /** Holds every write's answer until it resolves. */
  gate: Promise<void> = Promise.resolve()
) => {
  const state = { current: start, connected: true }
  const patchItem = vi.fn<WebApiShape["patchItem"]>((_id, itemId, patch) =>
    Effect.promise(() => gate).pipe(
      Effect.andThen(Effect.sleep(answersAfter)),
      Effect.andThen(() => answer(itemId, patch))
    )
  )
  const answer = (itemId: ShoppingListItemId, patch: ItemPatch) =>
    Effect.suspend(() => {
      if (patch.version !== state.current.version) {
        return Effect.fail(new RevisionConflict({ kind: "ShoppingList", current: state.current.version }))
      }
      state.current = {
        ...state.current,
        version: AggregateVersion.make(state.current.version + 1),
        items: state.current.items.map((item) =>
          item.id === itemId ? { ...item, checked: patch.checked ?? item.checked } : item
        )
      }
      return Effect.succeed({ checkpointId, list: state.current })
    })
  let reads = 0
  const api = fakeApi({
    // The page reads version 1; by the time the Member ticks, another Member has made it 2.
    currentList: Effect.suspend(() => {
      reads += 1
      if (reads > 1 && !state.connected) return Effect.fail(new ApiUnavailable({ cause: "offline" }))
      return Effect.succeed(Option.some(reads === 1 ? start : state.current))
    }),
    patchItem,
    ...overrides
  })
  return { state, patchItem, api }
}

describe("ticking a list another Member just changed", () => {
  it.each<readonly [string, Duration.Input]>([
    ["one after the other", "0 millis"],
    ["the second before the first is answered", "50 millis"]
  ])("keeps both of two quick ticks, %s", async (_case, answersAfter) => {
    const user = userEvent.setup()
    const { state, api } = server(twoLines(1), answersAfter)
    renderApp(path, { api })
    const milk = await screen.findByRole<HTMLInputElement>("checkbox", { name: /Milk/ })
    const flour = screen.getByRole<HTMLInputElement>("checkbox", { name: /Flour/ })
    // Another Member changes the list.
    state.current = { ...state.current, version: AggregateVersion.make(2) }

    await user.click(milk)
    await user.click(flour)

    await waitFor(() => {
      expect(state.current.items.map((item) => item.checked)).toEqual([true, true])
    })
    expect(screen.queryByText("Couldn't save. The list was reloaded.")).toBeNull()
    expect(milk.checked).toBe(true)
    expect(flour.checked).toBe(true)
  })
})

describe("a write queued behind one another Member crossed", () => {
  it("is not made on a list the Member has not seen, and says so", async () => {
    const user = userEvent.setup()
    const addItem = vi.fn<WebApiShape["addItem"]>(() => Effect.die("not expected"))
    // The tick is answered only once Salt is added, so the new line is queued before the conflict is known.
    let open: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const { state, api } = server(twoLines(1), "0 millis", { addItem }, gate)
    renderApp(path, { api })
    const milk = await screen.findByRole<HTMLInputElement>("checkbox", { name: /Milk/ })
    state.current = { ...state.current, version: AggregateVersion.make(2) }

    await user.click(milk)
    await user.type(screen.getByRole("textbox", { name: "Add item" }), "Salt{Enter}")
    open()

    expect(await screen.findByText("Couldn't save. The list was reloaded.")).toBeDefined()
    expect(addItem).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(state.current.items.map((item) => item.checked)).toEqual([true, false])
    })
  })

  it("keeps a tick for later when the list cannot be read again for want of a connection", async () => {
    const user = userEvent.setup()
    const { state, api } = server(twoLines(1))
    renderApp(path, { api })
    const milk = await screen.findByRole<HTMLInputElement>("checkbox", { name: /Milk/ })
    state.current = { ...state.current, version: AggregateVersion.make(2) }
    state.connected = false

    await user.click(milk)

    await waitFor(() => {
      expect(window.localStorage.getItem(parkedTicksKey)).not.toBeNull()
    })
    expect(milk.checked).toBe(true)
    expect(screen.queryByText("Couldn't save. The list was reloaded.")).toBeNull()
  })
})

describe("a refused write to the list", () => {
  it("says why when the Pantry refuses what was bought", () => {
    expect(refusalText(en, new PantryAmountTooLarge({ itemName: "Flour" }))).toBe(
      "That is more than the Pantry can hold."
    )
    expect(refusalText(en, new PantryUnitNotConvertible({ itemName: "Flour", unit: "cup", accepted: ["g"] }))).toBe(
      "That unit does not fit this food. Use g, ml or pieces."
    )
    expect(refusalText(en, new ShoppingListFull())).toBe("The list is full.")
    expect(refusalText(en, undefined)).toBe("Couldn't save. The list was reloaded.")
  })
})
