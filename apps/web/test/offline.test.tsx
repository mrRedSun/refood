// @vitest-environment happy-dom
import { AgentCheckpointId, MemberId, ShoppingListId, ShoppingListItemId } from "@refood/domain"
import { act, screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { localTickStore, park, parkedTicksKey } from "../src/features/plan/offlineTicks.ts"
import { dataCacheName, shellCacheName } from "../src/offline/policy.ts"
import { marta } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { memoryCaches } from "./memoryCaches.ts"
import { planIds, shoppingList } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const notice =
  "You're offline. Ticks on the list are saved once you're back; other changes and the chef need a connection."

const network = (online: boolean) => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online)
  act(() => {
    window.dispatchEvent(new Event(online ? "online" : "offline"))
  })
}

describe("being offline", () => {
  it("is said while the network is gone, and no longer once it is back", async () => {
    renderApp("/chat")
    await screen.findByRole("textbox", { name: "Message to the chef" })
    expect(screen.queryByText(notice)).toBeNull()
    network(false)
    expect(screen.getByText(notice)).toBeDefined()
    network(true)
    expect(screen.queryByText(notice)).toBeNull()
  })
})

describe("ticking the list offline", () => {
  const path = "/plan?week=2027-01-04&view=shopping"
  const lost = "The ticks you made offline couldn't be saved. The list was reloaded."

  /** The api as a connection sees it: unreachable while `connected` is false. */
  const shop = (start = shoppingList()) => {
    const state = { connected: true, current: start }
    const patchItem = vi.fn<WebApiShape["patchItem"]>((_id, _item, patch) => {
      if (!state.connected) return Effect.fail(new ApiUnavailable({ cause: "offline" }))
      state.current = shoppingList(patch.checked, state.current.version + 1)
      return Effect.succeed({ checkpointId: AgentCheckpointId.make(planIds.checkpoint), list: state.current })
    })
    const api = fakeApi({
      currentList: Effect.suspend(() =>
        state.connected
          ? Effect.succeed(Option.some(state.current))
          : Effect.fail(new ApiUnavailable({ cause: "offline" }))
      ),
      patchItem
    })
    return { state, patchItem, api }
  }

  const milk = () => screen.findByRole<HTMLInputElement>("checkbox", { name: /Milk/ })

  it("keeps a tick made offline and sends it when the connection is back", async () => {
    const user = userEvent.setup()
    const { state, patchItem, api } = shop()
    renderApp(path, { api })
    const box = await milk()
    state.connected = false
    network(false)
    await user.click(box)
    await waitFor(() => {
      expect(window.localStorage.getItem(parkedTicksKey)).not.toBeNull()
    })
    expect(box.checked).toBe(true)
    expect(screen.queryByText("Couldn't save. The list was reloaded.")).toBeNull()

    state.connected = true
    network(true)
    await waitFor(() => {
      expect(window.localStorage.getItem(parkedTicksKey)).toBeNull()
    })
    expect(patchItem.mock.calls.map((call) => call[2])).toEqual([
      { version: 1, checked: true },
      { version: 1, checked: true }
    ])
    expect(state.current.items[0]?.checked).toBe(true)
    expect((await milk()).checked).toBe(true)
  })

  it("shows ticks kept from before a reload, and sends them once the list can be read", async () => {
    localTickStore(() => window.localStorage).write(
      park(
        undefined,
        { memberId: marta.id, listId: ShoppingListId.make(planIds.list) },
        ShoppingListItemId.make(planIds.milk),
        true
      )
    )
    const { state, patchItem, api } = shop()
    state.connected = false
    network(false)
    renderApp(path, { api })
    expect(await screen.findByText(/Ticks on the list are saved once you're back/)).toBeDefined()
    expect(patchItem).not.toHaveBeenCalled()

    state.connected = true
    network(true)
    expect((await milk()).checked).toBe(true)
    await waitFor(() => {
      expect(state.current.items[0]?.checked).toBe(true)
    })
    expect(window.localStorage.getItem(parkedTicksKey)).toBeNull()
  })

  it("never sends another Member's ticks left on the device", async () => {
    localTickStore(() => window.localStorage).write(
      park(
        undefined,
        { memberId: MemberId.make("0d2f4b6a-8c1e-4d3f-9a5b-7c9e1a3b5d7f"), listId: ShoppingListId.make(planIds.list) },
        ShoppingListItemId.make(planIds.milk),
        true
      )
    )
    const { patchItem, api } = shop()
    renderApp(path, { api })
    expect((await milk()).checked).toBe(false)
    await waitFor(() => {
      expect(window.localStorage.getItem(parkedTicksKey)).toBeNull()
    })
    expect(patchItem).not.toHaveBeenCalled()
  })

  it("says so when the list was replaced before the ticks could go", async () => {
    localTickStore(() => window.localStorage).write(
      park(
        undefined,
        { memberId: marta.id, listId: ShoppingListId.make("9c1e3a5b-7d8f-4b2c-8d6e-8f0a2b4c6d7e") },
        ShoppingListItemId.make(planIds.milk),
        true
      )
    )
    const { patchItem, api } = shop()
    renderApp(path, { api })
    expect(await screen.findByText(lost)).toBeDefined()
    expect(patchItem).not.toHaveBeenCalled()
    expect((await milk()).checked).toBe(false)
    expect(window.localStorage.getItem(parkedTicksKey)).toBeNull()
  })
})

describe("signing out", () => {
  it("leaves nothing of the Member on the device, and keeps the app's own files", async () => {
    const caches = memoryCaches(window.location.origin)
    await (await caches.open(dataCacheName("lists"))).put("/api/shopping-lists/current", new Response("{}"))
    await caches.open(shellCacheName("v1"))
    Object.defineProperty(window, "caches", { value: caches, configurable: true })
    localTickStore(() => window.localStorage).write(
      park(
        undefined,
        { memberId: marta.id, listId: ShoppingListId.make(planIds.list) },
        ShoppingListItemId.make(planIds.milk),
        true
      )
    )
    window.localStorage.setItem("refood.cooking.some-recipe", "{}")
    window.localStorage.setItem("refood.finishing.some-slot", "{}")
    window.localStorage.setItem("refood.mealPrep.some-member", "{}")
    window.localStorage.setItem("refood.timers.some-member", "{}")
    window.localStorage.setItem("refood.preferences", '{"theme":"dark"}')
    try {
      const user = userEvent.setup()
      renderApp("/profile")
      await user.click(await screen.findByRole("button", { name: "Sign out" }))
      expect(await screen.findByRole("button", { name: "Sign in" })).toBeDefined()
      expect(caches.names()).toEqual([shellCacheName("v1")])
      expect(window.localStorage.getItem(parkedTicksKey)).toBeNull()
      expect(window.localStorage.getItem("refood.cooking.some-recipe")).toBeNull()
      expect(window.localStorage.getItem("refood.finishing.some-slot")).toBeNull()
      expect(window.localStorage.getItem("refood.mealPrep.some-member")).toBeNull()
      expect(window.localStorage.getItem("refood.timers.some-member")).toBeNull()
      // The device's own choices stay.
      expect(window.localStorage.getItem("refood.preferences")).not.toBeNull()
    } finally {
      Reflect.deleteProperty(window, "caches")
    }
  })
})
