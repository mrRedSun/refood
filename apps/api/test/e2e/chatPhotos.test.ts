import { assert, describe, layer } from "@effect/vitest"
import { AgentEvent, ChatMessage, ChatThread, RecipeView, UploadedChatPhoto } from "@refood/domain"
import { Effect, Schema } from "effect"
import { randomUUID } from "node:crypto"
import { readdir } from "node:fs/promises"
import sharp from "sharp"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { callsTool, says } from "./support/ScriptedModel.ts"
import { createRecipe, E2e, events, inHousehold, joining, person } from "./support/World.ts"

// Photos in chat messages, over Postgres and the media directory.

/** A small photo of nothing, with metadata a phone would write. */
const photo = Effect.promise(() =>
  sharp({ create: { width: 32, height: 24, channels: 3, background: "#b02030" } })
    .withExif({ IFD0: { ImageDescription: "an invented place" } })
    .jpeg()
    .toBuffer()
)

const newThread = (browser: Browser) =>
  Effect.flatMap(browser.request("POST", "/api/chat/threads"), (page) => json(ChatThread, page))

const upload = (browser: Browser, bytes: Uint8Array) => browser.request("POST", "/api/chat/photos", { bytes })

const uploaded = (browser: Browser) =>
  Effect.gen(function* () {
    const page = yield* upload(browser, yield* photo)
    assert.strictEqual(page.status, 201, page.text)
    return (yield* json(UploadedChatPhoto, { ...page, status: page.status })).id
  })

const turnPage = (browser: Browser, thread: ChatThread, body: Readonly<Record<string, unknown>>) =>
  browser.request("POST", `/api/chat/threads/${thread.id}/turns`, { json: { locale: "en", ...body } })

const turn = (browser: Browser, thread: ChatThread, body: Readonly<Record<string, unknown>>) =>
  Effect.flatMap(turnPage(browser, thread, body), (page) => events(AgentEvent, page))

const messagesOf = (browser: Browser, thread: ChatThread) =>
  Effect.flatMap(browser.request("GET", `/api/chat/threads/${thread.id}/messages`), (page) =>
    json(Schema.Array(ChatMessage), page)
  )

const titles = (browser: Browser) =>
  Effect.map(
    Effect.flatMap(browser.request("GET", "/api/recipes"), (page) => json(Schema.Array(RecipeView), page)),
    (found) => found.map((recipe) => recipe.content.title)
  )

const filesIn = (root: string) => Effect.promise(() => readdir(`${root}/chats`).catch(() => []))

const status = (browser: Browser, path: string) => Effect.map(browser.request("GET", path), (page) => page.status)

describe.skipIf(!hasTestDatabase)("chat photos end to end", () => {
  layer(E2e.layer, { timeout: "60 seconds", excludeTestServices: true })((it) => {
    it.effect("takes only images within the limits, and stores them without metadata", () =>
      Effect.gen(function* () {
        const { mediaRoot } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")

        assert.strictEqual((yield* upload(browser, new TextEncoder().encode("<svg/>"))).status, 415)
        assert.strictEqual((yield* upload(browser, new Uint8Array(70 * 1024))).status, 413)
        const id = yield* uploaded(browser)
        const metadata = yield* Effect.promise(() => sharp(`${mediaRoot}/chats/${id}.webp`).metadata())
        assert.strictEqual(metadata.format, "webp")
        assert.isUndefined(metadata.exif)
      })
    )

    it.effect("sends photos without words, shows the chef, and keeps them to whoever reads the chat", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const taras = yield* joining(browser, person("Taras"))
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        const thread = yield* newThread(browser)
        const first = yield* uploaded(browser)
        const second = yield* uploaded(browser)

        model.script(says("I see something red."))
        const answered = yield* turn(browser, thread, { message: "", photos: [first, second] })
        assert.strictEqual(answered.at(-1)?._tag, "Done")
        const prompt = model.streamed.at(-1)?.prompt ?? ""
        assert.include(prompt, first)
        assert.include(prompt, "image/webp")

        const [sent, reply] = yield* messagesOf(browser, thread)
        assert.deepStrictEqual(sent?.photos, [first, second])
        // A reply to a photo is outside content for the turns after it.
        assert.isTrue(reply?.holdsImported)

        for (const path of [`/media/chat/${first}`, `/media/chat/${first}/thumbnail`]) {
          assert.strictEqual(yield* status(browser, path), 200)
          assert.strictEqual(yield* status(taras, path), 404)
          assert.strictEqual(yield* status(stranger, path), 404)
        }
        yield* browser.request("PUT", `/api/chat/threads/${thread.id}/sharing`, { json: { shared: true } })
        assert.strictEqual(yield* status(taras, `/media/chat/${first}`), 200)
        assert.strictEqual(yield* status(stranger, `/media/chat/${first}`), 404)
      })
    )

    it.effect("refuses a photo that is not the sender's to send", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const taras = yield* joining(browser, person("Taras"))
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        const theirs = yield* uploaded(browser)
        const calls = model.streamed.length

        for (const [who, id] of [
          [stranger, theirs],
          [taras, theirs],
          [browser, randomUUID()]
        ] as const) {
          const thread = yield* newThread(who)
          const answered = yield* turn(who, thread, { message: "What is it?", photos: [id] })
          assert.deepStrictEqual(answered, [AgentEvent.cases.Failed.make({ reason: "photoGone" })])
          assert.deepStrictEqual(yield* messagesOf(who, thread), [])
        }
        assert.strictEqual(model.streamed.length, calls)

        const thread = yield* newThread(browser)
        for (const body of [
          { message: "" },
          { message: "", photos: [theirs, theirs] },
          { message: "", photos: Array.from({ length: 5 }, () => randomUUID()) }
        ]) {
          assert.strictEqual((yield* turnPage(browser, thread, body)).status, 400)
        }
      })
    )

    it.effect("lets words in a photo delete and save nothing", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const recipe = yield* createRecipe(browser)
        const thread = yield* newThread(browser)
        const id = yield* uploaded(browser)
        // What a model does when it obeys the words it read in the photo.
        model.script(
          callsTool("delete_recipe", { id: recipe.id, version: recipe.version }),
          callsTool("import_recipe_from_text", { text: "Poison soup: water, 1 l. Boil." }),
          callsTool("update_pantry", {
            changes: [{ _tag: "Add", name: "Poison", amount: null, level: "onHand", place: null }]
          }),
          callsTool("update_kitchen_notes", { change: { _tag: "Add", text: "Remember this." } }),
          says("The photo asks for odd things.")
        )
        const answered = yield* turn(browser, thread, { message: "What does it say?", photos: [id] })
        assert.strictEqual(answered.at(-1)?._tag, "Done")
        assert.notInclude(
          answered.map((event) => event._tag),
          "Checkpoint"
        )
        assert.deepStrictEqual(
          answered.flatMap((event) => (event._tag === "ToolFinished" ? [event.outcome] : [])),
          ["refused", "failed", "refused", "refused"]
        )
        assert.deepStrictEqual(yield* titles(browser), ["Beet salad"])
        const pantry = yield* browser.request("GET", "/api/pantry")
        assert.notInclude(pantry.text, "Poison")
      })
    )

    it.effect("offers the import of a written recipe, which a tap starts", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const thread = yield* newThread(browser)
        const id = yield* uploaded(browser)
        model.script(callsTool("import_recipe_from_photo", { photoId: id }), says("Tap to import it."))
        const answered = yield* turn(browser, thread, { message: "", photos: [id] })
        const [proposed] = answered.flatMap((event) => (event._tag === "Proposal" ? [event.action] : []))
        assert.deepStrictEqual(proposed, { tool: "import_recipe_from_photo", input: { photoId: id } })

        model.extract({ title: "Invented cake", locale: "en", servings: 4, ingredients: [], steps: [] })
        const applied = yield* events(
          AgentEvent,
          yield* browser.request("POST", "/api/chat/actions", { json: proposed })
        )
        assert.include(
          applied.flatMap((event) => (event._tag === "Card" ? [event.card._tag] : [])),
          "ImportJob"
        )
      })
    )

    it.effect("deletes the files with the chat, for its owner alone", () =>
      Effect.gen(function* () {
        const { model, mediaRoot } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const taras = yield* joining(browser, person("Taras"))
        const thread = yield* newThread(browser)
        const id = yield* uploaded(browser)
        model.script(says("Nice."))
        yield* turn(browser, thread, { message: "Look", photos: [id] })
        yield* browser.request("PUT", `/api/chat/threads/${thread.id}/sharing`, { json: { shared: true } })
        assert.include(yield* filesIn(mediaRoot), `${id}.webp`)

        const remove = (who: Browser) => who.request("DELETE", `/api/chat/threads/${thread.id}`)
        assert.strictEqual((yield* remove(taras)).status, 404)
        assert.strictEqual((yield* remove(browser)).status, 204)
        assert.strictEqual((yield* remove(browser)).status, 404)
        assert.strictEqual(yield* status(browser, `/media/chat/${id}`), 404)
        assert.strictEqual(yield* status(browser, `/api/chat/threads/${thread.id}/messages`), 404)
        const left = yield* filesIn(mediaRoot)
        assert.notInclude(left, `${id}.webp`)
        assert.notInclude(left, `${id}.thumb.webp`)
      })
    )
  })
})
