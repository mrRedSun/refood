// @vitest-environment happy-dom
import {
  AgentCheckpointId,
  AggregateVersion,
  PantryAmountTooLarge,
  PantryUnitNotConvertible,
  RevisionConflict,
  ShoppingListFull,
  ShoppingListItemId,
  type ShoppingList
} from "@refood/domain"
import { screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Duration, Effect, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import type { WebApiShape } from "../src/api/WebApi.ts"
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
const server = (start: ShoppingList, answersAfter: Duration.Input = "0 millis") => {
  const state = { current: start }
  const patchItem = vi.fn<WebApiShape["patchItem"]>((_id, itemId, patch) =>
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
    }).pipe(Effect.delay(answersAfter))
  )
  let reads = 0
  const api = fakeApi({
    // The page reads version 1; by the time the Member ticks, another Member has made it 2.
    currentList: Effect.sync(() => {
      reads += 1
      return Option.some(reads === 1 ? start : state.current)
    }),
    patchItem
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
