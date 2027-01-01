// @vitest-environment happy-dom
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import {
  AgentCheckpointId,
  ChatHistoryMessage,
  decidePhotoApply,
  PantryChange,
  pantryLineChange,
  type PantryPhotoApplied,
  PantryPhotoStale,
  type UndoStanding
} from "@refood/domain"
import { DateTime, Effect, Option, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import type { WebApiShape } from "../src/api/WebApi.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { fakeKitchen } from "./kitchen.ts"
import { fakePantry, pantryItem } from "./pantryFixtures.ts"
import { planIds } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const checkpointId = Schema.decodeUnknownSync(AgentCheckpointId)("88888888-1111-4222-8333-444444444444")

const proposal = {
  shows: "home",
  places: ["fridge"],
  foods: [
    { name: "Milk", amount: { quantity: 1000, unit: "ml" }, place: "fridge", sure: true },
    { name: "Flour", amount: { quantity: 1000, unit: "g" }, place: "fridge", sure: true },
    { name: "Yoghurt", amount: null, place: "fridge", sure: false }
  ]
}

const photoCard = (applied: object | null = null) => ({ _tag: "PantryPhoto", proposal, applied })

const appliedBefore = {
  at: "2027-01-04T09:05:00.000Z",
  checkpointId,
  changes: [{ _tag: "Added", after: { name: "Flour", place: "fridge", stock: { _tag: "Staple", level: "onHand" } } }]
}

const cardId = (n: number) => `5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f7${String(n)}`

/** A saved reply for each card, as the api answers a thread. An applied card comes with its change. */
const repliesWith = (
  cards: readonly ReturnType<typeof photoCard>[],
  standing: UndoStanding
): WebApiShape["messages"] => {
  const messages = cards.map((card, index) =>
    Schema.decodeUnknownSync(ChatHistoryMessage)({
      author: "agent",
      text: "Here.",
      at: `2027-01-04T09:0${String(index)}:00.000Z`,
      holdsImported: false,
      photos: [],
      cards: [{ id: cardId(index), card }],
      changes: card.applied === null ? [] : [{ checkpointId, of: { _tag: "Applied", cardId: cardId(index) }, standing }]
    })
  )
  return () => Effect.succeed(messages)
}

/** The api over a fake Pantry, deciding a tap as the server does. */
const kitchenWith = (cards: readonly ReturnType<typeof photoCard>[], standing: UndoStanding = "ready") => {
  const pantry = fakePantry([
    pantryItem(1, "Milk", "fridge", { quantity: 500, unit: "ml" }),
    pantryItem(3, "Cream", "fridge", { quantity: 200, unit: "ml" })
  ])
  const applyPantryPhoto = vi.fn<WebApiShape["applyPantryPhoto"]>((_, request) =>
    Effect.suspend(() => {
      const decision = decidePhotoApply(pantry.items(), ["fridge"], request)
      if (decision._tag === "Stale") return Effect.fail(new PantryPhotoStale())
      return pantry.api.changePantry(decision.changes).pipe(
        Effect.orDie,
        Effect.map(({ changed }): PantryPhotoApplied => ({
          at: DateTime.makeUnsafe("2027-01-04T09:05:00.000Z"),
          checkpointId,
          changes: changed.map(pantryLineChange)
        }))
      )
    })
  )
  const undo = vi.fn<WebApiShape["undo"]>(() => Effect.succeed({ undoCheckpointId: checkpointId, cart: Option.none() }))
  const open = () =>
    renderApp(`/chat?thread=${planIds.thread}`, {
      api: fakeApi({ messages: repliesWith(cards, standing), ...pantry.api, applyPantryPhoto, undo }),
      kitchen: fakeKitchen({ recipes: {} })
    })
  return { pantry, applyPantryPhoto, undo, open }
}

const card = () => screen.findByRole("region", { name: "Update the Pantry" })
/** The card once applied, which lists what was written. */
const written = () => screen.findByRole("region", { name: "Pantry updated" })

const apply = (region: HTMLElement, changes: string) =>
  within(region).findByRole("button", { name: `Apply ${changes}` })

describe("the photo's card", () => {
  it("writes nothing until its button is tapped, then exactly what is ticked", async () => {
    const { pantry, applyPantryPhoto, open } = kitchenWith([photoCard()])
    open()
    const region = await card()
    const button = await apply(region, "2 changes")
    expect(within(region).getByRole<HTMLInputElement>("checkbox", { name: "Yoghurt" }).checked).toBe(false)
    expect(applyPantryPhoto).not.toHaveBeenCalled()
    expect(pantry.sent).toEqual([])

    await userEvent.click(button)
    const done = await written()
    expect(within(done).getByText(/^Applied at .* · 2 changes$/)).toBeDefined()
    expect(
      pantry
        .items()
        .map((item) => item.name)
        .toSorted()
    ).toEqual(["Cream", "Flour", "Milk"])
    expect(within(done).queryByRole("button", { name: /^Apply/ })).toBeNull()
  })

  it("renames a food and marks an item gone before applying", async () => {
    const { pantry, open } = kitchenWith([photoCard()])
    open()
    const region = await card()
    await userEvent.click(await within(region).findByRole("button", { name: "Edit Flour" }))
    const name = within(region).getByRole("textbox", { name: "Name" })
    await userEvent.clear(name)
    await userEvent.type(name, "Rye flour{Enter}")
    await userEvent.click(within(region).getByRole("button", { name: "Not in the photos · 1" }))
    await userEvent.click(within(region).getByRole("checkbox", { name: "Remove Cream" }))

    await userEvent.click(await apply(region, "3 changes"))
    await waitFor(() => {
      expect(
        pantry
          .items()
          .map((item) => item.name)
          .toSorted()
      ).toEqual(["Milk", "Rye flour"])
    })
  })

  it("shows the new comparison, and writes nothing, when the Pantry changed meanwhile", async () => {
    const { pantry, open } = kitchenWith([photoCard()])
    open()
    const region = await card()
    const button = await apply(region, "2 changes")
    const milk = pantryItem(1, "Milk", "fridge", "onHand")
    pantry.elsewhere([PantryChange.cases.Set.make({ itemId: milk.id, version: milk.version, stock: milk.stock })])
    const sent = pantry.sent.length

    await userEvent.click(button)
    expect(await within(region).findByText(/The Pantry changed meanwhile/)).toBeDefined()
    expect(pantry.sent).toHaveLength(sent)
    // Only the flour is left to change: the milk is kept by level now.
    await userEvent.click(await apply(region, "1 change"))
    expect(within(await written()).getByText(/^Applied at/)).toBeDefined()
  })

  it("comes back applied after a reload, and opens again after Undo", async () => {
    const { undo, open } = kitchenWith([photoCard(appliedBefore)])
    open()
    const done = await written()
    expect(within(done).getByText(/^Applied at .* · 1 change$/)).toBeDefined()
    await userEvent.click(within(done).getByRole("button", { name: "Undo" }))
    expect(undo).toHaveBeenCalledWith(checkpointId)
    const region = await card()
    expect(await within(region).findByText("Undone. You can apply it again.")).toBeDefined()
    expect(await apply(region, "2 changes")).toBeDefined()
  })

  it("opens again for a card whose changes were undone before the reload", async () => {
    const { open } = kitchenWith([photoCard(appliedBefore)], "undone")
    open()
    const region = await card()
    expect(await apply(region, "2 changes")).toBeDefined()
  })

  it("leaves only the newest card to apply", async () => {
    const { open } = kitchenWith([photoCard(), photoCard()])
    open()
    await waitFor(() => {
      expect(screen.getAllByRole("region", { name: "Update the Pantry" })).toHaveLength(2)
    })
    const [older, newer] = screen.getAllByRole("region", { name: "Update the Pantry" })
    if (older === undefined || newer === undefined) throw new Error("two cards")
    expect(within(older).getByText(/A newer photo has its own card/)).toBeDefined()
    expect(within(older).queryByRole("button")).toBeNull()
    expect(await apply(newer, "2 changes")).toBeDefined()
  })
})
