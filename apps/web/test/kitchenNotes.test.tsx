// @vitest-environment happy-dom
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import {
  AgentCheckpointId,
  AggregateVersion,
  type KitchenNoteId,
  KitchenNoteNotFound,
  KitchenNoteView,
  RevisionConflict
} from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { ids } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const noteOf = (id: string, text: string, authorId: string = ids.marta) =>
  Schema.decodeUnknownSync(KitchenNoteView)({
    id,
    householdId: ids.household,
    text,
    authorId,
    version: 2,
    addedAt: "2026-12-30T10:00:00Z"
  })

const oven = noteOf("1f0e2d3c-4b5a-4c6d-8e7f-9a0b1c2d3e4f", "Our oven runs hot.")
const dill = noteOf("2a1b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", "We never use dill.")
const checkpoint = AgentCheckpointId.make("3b2c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e")

const open = (overrides: Partial<WebApiShape>) => renderApp("/profile/kitchen-notes", { api: fakeApi(overrides) })

const deleteDill = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "Delete note: We never use dill." }))
  return screen.findByRole("dialog", { name: "Delete this note?" })
}

describe("kitchen notes on their own page", () => {
  it("are one row in Profile, which opens their page, and Back returns", async () => {
    const { router } = renderApp("/profile", { api: fakeApi({ kitchenNotes: Effect.succeed([oven, dill]) }) })
    const row = await screen.findByRole("button", { name: /Kitchen notes/ })
    expect(screen.queryByText("Our oven runs hot.")).toBeNull()
    await userEvent.click(row)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/profile/kitchen-notes")
    })
    expect(await screen.findByText("Our oven runs hot.")).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Kitchen notes" })).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Back to profile" }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/profile")
    })
  })
})

describe("kitchen notes on their page", () => {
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
    let kept: readonly KitchenNoteView[] = [dill]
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
    let kept: readonly KitchenNoteView[] = [dill]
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

  it("says who added each note and when", async () => {
    const theirs = noteOf("4c3d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f", "No spice for the kids.", ids.taras)
    open({ kitchenNotes: Effect.succeed([dill, theirs]) })
    expect(await screen.findByText("Added by you, Dec 30, 2026")).toBeTruthy()
    expect(screen.getByText("Added by Taras Melnyk, Dec 30, 2026")).toBeTruthy()
  })

  it("adds a note, and offers to undo it", async () => {
    let kept: readonly KitchenNoteView[] = []
    const addKitchenNote = vi.fn((text: string) =>
      Effect.sync(() => {
        const note = noteOf("5d4e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f8a", text)
        kept = [note]
        return { note, checkpointId: checkpoint }
      })
    )
    open({ kitchenNotes: Effect.suspend(() => Effect.succeed(kept)), addKitchenNote })
    await userEvent.click(await screen.findByRole("button", { name: "Add a note" }))
    const dialog = await screen.findByRole("dialog", { name: "Add a kitchen note" })
    const save = within(dialog).getByRole("button", { name: "Save note" })
    expect(save).toHaveProperty("disabled", true)
    await userEvent.type(within(dialog).getByLabelText("What the chef should keep in mind"), "  We never use dill.  ")
    await userEvent.click(save)
    expect(await screen.findByText("We never use dill.")).toBeTruthy()
    expect(addKitchenNote).toHaveBeenCalledExactlyOnceWith("We never use dill.")
    expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy()
  })

  it("changes a note in place, based on the version read", async () => {
    let kept: readonly KitchenNoteView[] = [dill]
    const editKitchenNote = vi.fn((_id: KitchenNoteId, _version: AggregateVersion, text: string) =>
      Effect.sync(() => {
        const note = { ...dill, text }
        kept = [note]
        return { note, checkpointId: checkpoint }
      })
    )
    open({ kitchenNotes: Effect.suspend(() => Effect.succeed(kept)), editKitchenNote })
    await userEvent.click(await screen.findByRole("button", { name: "Edit note: We never use dill." }))
    const dialog = await screen.findByRole("dialog", { name: "Edit kitchen note" })
    const field = within(dialog).getByLabelText("What the chef should keep in mind")
    expect(within(dialog).getByRole("button", { name: "Save note" })).toHaveProperty("disabled", true)
    await userEvent.clear(field)
    await userEvent.type(field, "We use dill only in soups.")
    await userEvent.click(within(dialog).getByRole("button", { name: "Save note" }))
    expect(await screen.findByText("We use dill only in soups.")).toBeTruthy()
    expect(editKitchenNote).toHaveBeenCalledExactlyOnceWith(dill.id, dill.version, "We use dill only in soups.")
  })

  it("shows a note someone else changed meanwhile, and overwrites nothing", async () => {
    let kept: readonly KitchenNoteView[] = [dill]
    open({
      kitchenNotes: Effect.suspend(() => Effect.succeed(kept)),
      editKitchenNote: () =>
        Effect.suspend(() => {
          kept = [{ ...dill, text: "We love dill now.", version: AggregateVersion.make(3) }]
          return Effect.fail(new RevisionConflict({ kind: "KitchenNote", current: AggregateVersion.make(3) }))
        })
    })
    await userEvent.click(await screen.findByRole("button", { name: "Edit note: We never use dill." }))
    const dialog = await screen.findByRole("dialog", { name: "Edit kitchen note" })
    await userEvent.type(within(dialog).getByLabelText("What the chef should keep in mind"), " Really.")
    await userEvent.click(within(dialog).getByRole("button", { name: "Save note" }))
    expect(await screen.findByText("We love dill now.")).toBeTruthy()
    expect(screen.getByText("That note had already changed. The list is up to date now.")).toBeTruthy()
  })
})
