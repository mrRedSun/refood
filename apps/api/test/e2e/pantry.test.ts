import { assert, describe, layer } from "@effect/vitest"
import { AgentEvent, ChatThread, PantryItem, PantryTold } from "@refood/domain"
import { Effect, Option, Schema, Stream } from "effect"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { callsTool, says } from "./support/ScriptedModel.ts"
import { E2e, events, inHousehold, person } from "./support/World.ts"

const items = (browser: Browser) =>
  Effect.flatMap(browser.request("GET", "/api/pantry"), (page) => json(Schema.Array(PantryItem), page))

const names = (browser: Browser) => Effect.map(items(browser), (found) => found.map((item) => item.name))

const threads = (browser: Browser) =>
  Effect.flatMap(browser.request("GET", "/api/chat/threads"), (page) => json(Schema.Array(ChatThread), page))

const tell = (browser: Browser, text: string) =>
  browser.request("POST", "/api/pantry/tell", { json: { text, locale: "en" } })

const told = (browser: Browser, text: string) => Effect.flatMap(tell(browser, text), (page) => json(PantryTold, page))

const undo = (browser: Browser, checkpointId: string) =>
  Effect.map(browser.request("POST", `/api/checkpoints/${checkpointId}/undo`), (page) => {
    assert.strictEqual(page.status, 200, page.text)
  })

const shopping = callsTool("update_pantry", {
  changes: [
    { _tag: "Add", name: "eggs", amount: { quantity: 10, unit: "piece" }, level: null, place: null },
    { _tag: "Add", name: "chicken", amount: { quantity: 1, unit: "kg" }, level: null, place: null },
    { _tag: "Add", name: "salt", amount: null, level: null, place: null }
  ]
})

describe.skipIf(!hasTestDatabase)("the Pantry in plain words, end to end", () => {
  layer(E2e.layer, { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("is kept by a chat turn: one call, one card and one Undo for three foods", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const thread = yield* Effect.flatMap(browser.request("POST", "/api/chat/threads"), (page) =>
          json(ChatThread, page)
        )
        model.script(shopping, says("All put away."))
        const answered = yield* Effect.flatMap(
          browser.request("POST", `/api/chat/threads/${thread.id}/turns`, {
            json: { message: "Bought 10 eggs, 1 kg of chicken and salt", locale: "en" }
          }),
          (page) => events(AgentEvent, page)
        )
        const cards = answered.filter((event) => event._tag === "Card")
        assert.strictEqual(cards.length, 1)
        assert.strictEqual(answered.filter((event) => event._tag === "ToolFinished").length, 1)
        assert.deepStrictEqual(yield* names(browser), ["Chicken", "Eggs", "Salt"])
        const checkpoint = answered.find((event) => event._tag === "Checkpoint")
        yield* undo(browser, checkpoint?.checkpointId ?? "")
        assert.deepStrictEqual(yield* names(browser), [])
      })
    )

    it.effect("is told without a chat, which saves no thread and answers with what to undo", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        model.script(shopping, says(""))
        const answer = yield* told(browser, "bought 10 eggs, 1 kg of chicken and salt")
        if (answer._tag !== "Changed") {
          return assert.fail(`Expected a change, got ${answer.words}`)
        }
        assert.deepStrictEqual(
          answer.changed.map((change) => change._tag),
          ["Added", "Added", "Added"]
        )
        assert.strictEqual(answer.items.length, 3)
        assert.deepStrictEqual(answer.words, Option.none())
        assert.deepStrictEqual(yield* threads(browser), [])
        assert.deepStrictEqual(yield* names(stranger), [])
        yield* undo(browser, answer.checkpointId)
        assert.deepStrictEqual(yield* names(browser), [])
      })
    )

    it.effect("answers with the chef's words when nothing changed, and offers no other tool", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        model.script(
          callsTool("update_kitchen_notes", {
            change: { _tag: "Add", text: "No dill", amount: null, level: null, place: null }
          }),
          says("I only keep the Pantry.")
        )
        const answer = yield* told(browser, "remember: no dill")
        assert.deepStrictEqual(answer, PantryTold.cases.Unchanged.make({ words: "I only keep the Pantry." }))
        assert.include(model.streamed.at(-1)?.prompt ?? "", "There is no such tool.")
        assert.strictEqual(model.streamed.at(-1)?.tools, 2)
      })
    )

    it.effect("says the chef is unavailable when it could not be asked", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        // Both attempts at the model's answer end with nothing.
        model.script(Stream.empty, Stream.empty)
        const answer = yield* tell(browser, "bought milk")
        assert.strictEqual(answer.status, 503, answer.text)
        assert.include(answer.text, "PantryChefUnavailable")
      })
    )

    it.effect("refuses a text over 500 characters", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        assert.strictEqual((yield* tell(browser, "a".repeat(501))).status, 400)
      })
    )
  })
})
