// @vitest-environment happy-dom
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { AgentCheckpointId, KitchenNote, KitchenNoteNotFound } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { ids } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const noteOf = (id: string, text: string) =>
  Schema.decodeUnknownSync(KitchenNote)({ id, householdId: ids.household, text, authorId: ids.marta, version: 2 })

const oven = noteOf("1f0e2d3c-4b5a-4c6d-8e7f-9a0b1c2d3e4f", "Our oven runs hot.")
const dill = noteOf("2a1b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", "We never use dill.")
const checkpoint = AgentCheckpointId.make("3b2c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e")

const open = (overrides: Partial<WebApiShape>) => renderApp("/profile", { api: fakeApi(overrides) })

const deleteDill = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "Delete note: We never use dill." }))
  return screen.findByRole("dialog", { name: "Delete this note?" })
}

describe("kitchen notes in Profile", () => {
  it("lists them in the order the api gives", async () => {
    open({ kitchenNotes: Effect.succeed([oven, dill]) })
    const first = await screen.findByText("Our oven runs hot.")
    const second = screen.getByText("We never use dill.")
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(screen.queryByText("No kitchen notes yet")).toBeNull()
  })

  it("says when there are none, and claims nothing about targets", async () => {
    open({})
    expect(await screen.findByText("No kitchen notes yet")).toBeTruthy()
    expect(screen.queryByText("Targets")).toBeNull()
    expect(screen.queryByText("No targets yet")).toBeNull()
  })

  it("deletes one only once confirmed, and offers to undo it", async () => {
    let kept: readonly KitchenNote[] = [dill]
    const removeKitchenNote = vi.fn(() =>
      Effect.sync(() => {
        kept = []
        return { checkpointId: checkpoint }
      })
    )
    const undo = vi.fn(() =>
      Effect.sync(() => {
        kept = [dill]
        return { undoCheckpointId: checkpoint, cart: Option.none() }
      })
    )
    open({ kitchenNotes: Effect.suspend(() => Effect.succeed(kept)), removeKitchenNote, undo })
    const dialog = await deleteDill()
    expect(removeKitchenNote).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete note" }))
    expect(await screen.findByText("No kitchen notes yet")).toBeTruthy()
    expect(removeKitchenNote).toHaveBeenCalledExactlyOnceWith(dill.id, dill.version)
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }))
    expect(await screen.findByText("We never use dill.")).toBeTruthy()
    expect(undo).toHaveBeenCalledExactlyOnceWith(checkpoint)
  })

  it("reads the list again when the note was changed meanwhile", async () => {
    let kept: readonly KitchenNote[] = [dill]
    open({
      kitchenNotes: Effect.suspend(() => Effect.succeed(kept)),
      removeKitchenNote: () =>
        Effect.suspend(() => {
          kept = [oven]
          return Effect.fail(new KitchenNoteNotFound())
        })
    })
    const dialog = await deleteDill()
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete note" }))
    expect(await screen.findByText("Our oven runs hot.")).toBeTruthy()
    expect(screen.getByText("That note had already changed. The list is up to date now.")).toBeTruthy()
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull()
    })
  })

  it("keeps the question open when the delete fails", async () => {
    open({
      kitchenNotes: Effect.succeed([dill]),
      removeKitchenNote: () => Effect.fail(new ApiUnavailable({ cause: "offline" }))
    })
    const dialog = await deleteDill()
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete note" }))
    expect(await screen.findByText("Couldn't delete the note. Try again.")).toBeTruthy()
    expect(screen.getByRole("dialog", { name: "Delete this note?" })).toBeTruthy()
  })

  it("offers to try again when they do not load", async () => {
    let online = false
    open({
      kitchenNotes: Effect.suspend(() =>
        online ? Effect.succeed([dill]) : Effect.fail(new ApiUnavailable({ cause: "offline" }))
      )
    })
    const failed = await screen.findByText("Couldn't load your kitchen notes.")
    online = true
    await userEvent.click(within(failed.parentElement ?? document.body).getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("We never use dill.")).toBeTruthy()
  })
})
