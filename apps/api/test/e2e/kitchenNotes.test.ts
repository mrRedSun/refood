// A Household's KitchenNotes as Profile reads, adds, edits and deletes them. Most notes are made as
// a Member makes them, by telling the chef.
import { assert, describe, layer } from "@effect/vitest"
import { AgentEvent, ChatThread, type KitchenNote, KitchenNoteView, KitchenNoteWritten } from "@refood/domain"
import { Effect, Schema } from "effect"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { callsTool, says } from "./support/ScriptedModel.ts"
import { E2e, events, inHousehold, joining, person, signedIn } from "./support/World.ts"

const Deleted = Schema.Struct({ checkpointId: Schema.String })

const list = (browser: Browser) => browser.request("GET", "/api/kitchen-notes")

const notes = (browser: Browser) => Effect.flatMap(list(browser), (page) => json(Schema.Array(KitchenNoteView), page))

const texts = (browser: Browser) => Effect.map(notes(browser), (found) => found.map((note) => note.text))

const remove = (browser: Browser, note: KitchenNote, version: number = note.version) =>
  browser.request("DELETE", `/api/kitchen-notes/${note.id}?version=${String(version)}`)

const remember = (browser: Browser, text: string) =>
  Effect.gen(function* () {
    const { model } = yield* E2e
    const thread = yield* Effect.flatMap(browser.request("POST", "/api/chat/threads"), (page) => json(ChatThread, page))
    model.script(callsTool("update_kitchen_notes", { change: { _tag: "Add", text } }), says("Noted."))
    yield* Effect.flatMap(
      browser.request("POST", `/api/chat/threads/${thread.id}/turns`, {
        json: { message: `Remember that ${text}`, locale: "en" }
      }),
      (page) => events(AgentEvent, page)
    )
  })

const add = (browser: Browser, text: string) => browser.request("POST", "/api/kitchen-notes", { json: { text } })

const edit = (browser: Browser, note: KitchenNote, text: string, version: number = note.version) =>
  browser.request("PATCH", `/api/kitchen-notes/${note.id}`, { json: { version, text } })

const first = (browser: Browser) =>
  Effect.flatMap(notes(browser), ([note]) =>
    note === undefined ? Effect.die(new Error("No note was saved")) : Effect.succeed(note)
  )

describe.skipIf(!hasTestDatabase)("KitchenNotes in Profile, end to end", () => {
  layer(E2e.layer, { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("lists the Household's notes newest first, to each of its Members", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        yield* remember(browser, "we never use dill")
        yield* remember(browser, "our oven runs hot")
        assert.deepStrictEqual(yield* texts(browser), ["our oven runs hot", "we never use dill"])
        const partner = yield* joining(browser, person("Taras"))
        assert.deepStrictEqual(yield* texts(partner), ["our oven runs hot", "we never use dill"])
      })
    )

    it.effect("shows another Household nothing and refuses its delete", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        yield* remember(browser, "we never use dill")
        const note = yield* first(browser)
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        assert.deepStrictEqual(yield* texts(stranger), [])
        const refused = yield* remove(stranger, note)
        assert.strictEqual(refused.status, 404, refused.text)
        assert.include(refused.text, "KitchenNoteNotFound")
        assert.notInclude(refused.text, "dill")
        assert.deepStrictEqual(yield* texts(browser), ["we never use dill"])
      })
    )

    it.effect("refuses someone signed out or without a Household", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        yield* remember(browser, "we never use dill")
        const note = yield* first(browser)
        const app = yield* E2e
        const nobody = app.browser()
        assert.strictEqual((yield* list(nobody)).status, 401)
        assert.strictEqual((yield* remove(nobody, note)).status, 401)
        const { browser: alone } = yield* signedIn(person("Petro"))
        assert.include((yield* list(alone)).text, "HouseholdRequired")
        assert.include((yield* remove(alone, note)).text, "HouseholdRequired")
        assert.deepStrictEqual(yield* texts(browser), ["we never use dill"])
      })
    )

    it.effect("deletes a note once, and gives it back on undo", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        yield* remember(browser, "we never use dill")
        const note = yield* first(browser)
        const stale = yield* remove(browser, note, note.version + 1)
        assert.strictEqual(stale.status, 409, stale.text)
        assert.include(stale.text, "RevisionConflict")
        const deleted = yield* Effect.flatMap(remove(browser, note), (page) => json(Deleted, page))
        assert.deepStrictEqual(yield* texts(browser), [])
        assert.strictEqual((yield* remove(browser, note)).status, 404)
        const undone = yield* browser.request("POST", `/api/checkpoints/${deleted.checkpointId}/undo`)
        assert.strictEqual(undone.status, 200, undone.text)
        assert.deepStrictEqual(yield* texts(browser), ["we never use dill"])
      })
    )

    it.effect("adds a note a Member writes, trimmed, with who and when, and takes it back on undo", () =>
      Effect.gen(function* () {
        const { browser, household } = yield* inHousehold(person("Olena"), "Kovals")
        const added = yield* Effect.flatMap(add(browser, "  Our oven runs hot.  "), (page) =>
          json(KitchenNoteWritten, page)
        )
        assert.strictEqual(added.note.text, "Our oven runs hot.")
        const [listed] = yield* notes(browser)
        assert.strictEqual(listed?.authorId, household.members[0]?.id)
        assert.strictEqual(listed?.text, "Our oven runs hot.")
        assert.strictEqual((yield* add(browser, "   ")).status, 400)
        assert.strictEqual((yield* add(browser, "x".repeat(501))).status, 400)
        const undone = yield* browser.request("POST", `/api/checkpoints/${added.checkpointId}/undo`)
        assert.strictEqual(undone.status, 200, undone.text)
        assert.deepStrictEqual(yield* texts(browser), [])
      })
    )

    it.effect("edits a note, refuses a stale edit and another Household's, and undoes it", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        yield* remember(browser, "we never use dill")
        const note = yield* first(browser)
        const stale = yield* edit(browser, note, "we use dill in soups", note.version + 1)
        assert.strictEqual(stale.status, 409, stale.text)
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        const foreign = yield* edit(stranger, note, "we love dill")
        assert.strictEqual(foreign.status, 404, foreign.text)
        assert.notInclude(foreign.text, "dill")
        const edited = yield* Effect.flatMap(edit(browser, note, "we use dill in soups"), (page) =>
          json(KitchenNoteWritten, page)
        )
        assert.deepStrictEqual(yield* texts(browser), ["we use dill in soups"])
        // The note kept its place and its author; only its text and version changed.
        assert.strictEqual(edited.note.id, note.id)
        assert.isAbove(edited.note.version, note.version)
        yield* browser.request("POST", `/api/checkpoints/${edited.checkpointId}/undo`)
        assert.deepStrictEqual(yield* texts(browser), ["we never use dill"])
      })
    )
  })
})
