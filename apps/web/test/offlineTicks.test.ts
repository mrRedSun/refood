import {
  AgentCheckpointId,
  AggregateVersion,
  RevisionConflict,
  ShoppingItemNotFound,
  ShoppingListId,
  ShoppingListItemId,
  type ShoppingList
} from "@refood/domain"
import { Effect, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import type { PlanApiShape } from "../src/api/planApi.ts"
import {
  localTickStore,
  park,
  parkedTicksKey,
  sendParked,
  withoutSent,
  type ParkedTicks
} from "../src/features/plan/offlineTicks.ts"
import { marta } from "./fixtures.ts"
import { planIds, shoppingList } from "./planFixtures.ts"

const listId = ShoppingListId.make(planIds.list)
const mine = { memberId: marta.id, listId }
const milk = ShoppingListItemId.make(planIds.milk)
const eggs = ShoppingListItemId.make("8b0d2f4a-6c7e-4a1b-9c5d-7e9f1a3b5c6d")
const checkpointId = AgentCheckpointId.make(planIds.checkpoint)

/** The fixture's one line, Milk, and Eggs after it. */
const withEggs = (list: ShoppingList, eggsChecked = false): ShoppingList => ({
  ...list,
  items: list.items.flatMap((item) => [item, { ...item, id: eggs, name: "Eggs", checked: eggsChecked }])
})

const memoryStorage = (): Storage => {
  const entries = new Map<string, string>()
  return {
    get length() {
      return entries.size
    },
    clear: () => {
      entries.clear()
    },
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => {
      entries.delete(key)
    },
    setItem: (key, value) => {
      entries.set(key, value)
    }
  }
}

describe("ticks made offline", () => {
  it("are kept in the order they were made, with the last tap on a line winning", () => {
    const parked = park(park(park(undefined, mine, milk, true), mine, eggs, true), mine, milk, false)
    expect([...parked.ticks]).toEqual([
      [milk, false],
      [eggs, true]
    ])
  })

  it("start again for another list", () => {
    const other = ShoppingListId.make("9c1e3a5b-7d8f-4b2c-8d6e-8f0a2b4c6d7e")
    expect([...park(park(undefined, mine, milk, true), { ...mine, listId: other }, eggs, true).ticks]).toEqual([
      [eggs, true]
    ])
  })

  it("keep what was ticked meanwhile once the rest is sent", () => {
    const sent = park(park(undefined, mine, milk, true), mine, eggs, true)
    const meanwhile = park(sent, mine, eggs, false)
    expect(withoutSent(sent, sent)).toBeUndefined()
    expect([...(withoutSent(meanwhile, sent)?.ticks ?? [])]).toEqual([[eggs, false]])
  })

  it("survive a reload, and a page that cannot read them starts without", () => {
    const storage = memoryStorage()
    const store = localTickStore(() => storage)
    const parked = park(park(undefined, mine, milk, true), mine, eggs, false)
    store.write(parked)
    expect(localTickStore(() => storage).read()).toEqual(parked)
    storage.setItem(parkedTicksKey, "{not json")
    expect(store.read()).toBeUndefined()
    store.write(undefined)
    expect(storage.getItem(parkedTicksKey)).toBeNull()
  })

  it("last as long as the page where storage refuses to keep them but still reads", () => {
    const storage = memoryStorage()
    const full: Storage = {
      length: 0,
      clear: () => undefined,
      key: () => null,
      removeItem: () => undefined,
      getItem: (key) => storage.getItem(key),
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError")
      }
    }
    const store = localTickStore(() => full)
    const parked = park(undefined, mine, milk, true)
    store.write(parked)
    expect(store.read()).toEqual(parked)
  })

  it("last as long as the page where storage is refused", () => {
    const store = localTickStore(() => {
      throw new DOMException("refused", "SecurityError")
    })
    const parked = park(undefined, mine, milk, true)
    store.write(parked)
    expect(store.read()).toEqual(parked)
  })
})

describe("sending ticks made offline", () => {
  const apiOver = (
    start: ShoppingList,
    overrides: Partial<Pick<PlanApiShape, "patchItem">> = {}
  ): { readonly api: Pick<PlanApiShape, "currentList" | "patchItem">; readonly patches: () => unknown[] } => {
    let current = start
    const patchItem = vi.fn<PlanApiShape["patchItem"]>((_id, itemId, patch) => {
      current = {
        ...current,
        version: AggregateVersion.make(current.version + 1),
        items: current.items.map((item) => (item.id === itemId ? { ...item, checked: patch.checked ?? false } : item))
      }
      return Effect.succeed({ checkpointId, list: current })
    })
    return {
      api: { currentList: Effect.sync(() => Option.some(current)), patchItem: overrides.patchItem ?? patchItem },
      patches: () => patchItem.mock.calls.map((call) => [call[1], call[2]])
    }
  }

  const parkedOf = (...ticks: readonly (readonly [ShoppingListItemId, boolean])[]): ParkedTicks => ({
    ...mine,
    ticks: new Map(ticks)
  })

  it("sends each on the version the one before answered, skipping a line already as ticked", async () => {
    const { api, patches } = apiOver(withEggs(shoppingList(false, 4), true))
    const replayed = await Effect.runPromise(sendParked(api, parkedOf([milk, true], [eggs, true])))
    expect(patches()).toEqual([[milk, { version: 4, checked: true }]])
    expect(replayed.sent).toBe(true)
    expect(Option.getOrUndefined(replayed.list)?.items.map((item) => item.checked)).toEqual([true, true])
  })

  it("skips a line removed meanwhile", async () => {
    const list = shoppingList(false, 2)
    const { api } = apiOver(list, { patchItem: () => Effect.fail(new ShoppingItemNotFound()) })
    const replayed = await Effect.runPromise(sendParked(api, parkedOf([milk, true])))
    expect(replayed).toEqual({ sent: true, list: Option.some(list) })
  })

  it("sends nothing to a list that was replaced", async () => {
    const other = { ...shoppingList(), id: ShoppingListId.make("9c1e3a5b-7d8f-4b2c-8d6e-8f0a2b4c6d7e") }
    const { api, patches } = apiOver(other)
    const replayed = await Effect.runPromise(sendParked(api, parkedOf([milk, true])))
    expect(replayed).toEqual({ sent: false, list: Option.some(other) })
    expect(patches()).toEqual([])
  })

  it("reads the list again when another write crossed it", async () => {
    let refusals = 1
    const { api, patches } = apiOver(shoppingList(false, 1))
    const crossing: PlanApiShape["patchItem"] = (...args) =>
      refusals-- > 0
        ? Effect.fail(new RevisionConflict({ kind: "ShoppingList", current: AggregateVersion.make(2) }))
        : api.patchItem(...args)
    const replayed = await Effect.runPromise(sendParked({ ...api, patchItem: crossing }, parkedOf([milk, true])))
    expect(replayed.sent).toBe(true)
    expect(patches()).toHaveLength(1)
  })
})
