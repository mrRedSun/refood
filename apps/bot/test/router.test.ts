import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { route } from "../src/Router.ts"
import { Update } from "../src/telegram/Update.ts"
import { bot, inGroup, inThread, message, olena, petro, tap } from "./support/updates.ts"

// Through JSON, as an update arrives, so an absent field is absent.
const routed = (raw: unknown) => route(Schema.decodeUnknownSync(Update)(JSON.parse(JSON.stringify(raw))), bot)
const command = (raw: unknown) => Option.getOrUndefined(routed(raw))?.command

const reel = "https://www.instagram.com/reel/C0abcdEfGhi/"

describe("the command router", () => {
  it("reads the commands of a private chat", () => {
    for (const [text, tag] of [
      ["/start link", "Start"],
      ["/help", "Help"],
      ["/link", "Link"],
      ["/unlink", "Unlink"],
      ["/reset", "Reset"],
      [`/recipe@${bot.username} ${reel}`, "ImportLink"],
      ["/recipe nonsense", "MissingLink"],
      ["/ask", "MissingQuestion"],
      ["/ask what goes into borshch?", "Ask"],
      ["/whatever", "Help"],
      ["what goes into borshch?", "Ask"]
    ] as const) {
      assert.strictEqual(command(message(olena, text))?._tag, tag, text)
    }
  })

  it("finds a video link inside prose, and takes a web page only after /recipe", () => {
    const video = command(message(olena, `look at this ${reel} tonight`))
    assert.strictEqual(video?._tag === "ImportLink" ? video.source : "", "Video")
    const page = command(message(olena, "/recipe https://example.org/borshch"))
    assert.strictEqual(page?._tag === "ImportLink" ? page.source : "", "Page")
    assert.strictEqual(command(message(olena, "see https://example.org/borshch"))?._tag, "Ask")
    assert.strictEqual(command(message(olena, "/recipe http://127.0.0.1/admin"))?._tag, "MissingLink")
  })

  it("answers in a group only when addressed", () => {
    for (const text of ["hello all", `dinner? ${reel}`, "/unknown", "/help@other_bot", `@${bot.username}x hi`]) {
      assert.isUndefined(command(inGroup(olena, text)), text)
    }
    assert.strictEqual(command(inGroup(olena, "/ask why salt?"))?._tag, "Ask")
    assert.strictEqual(command(inGroup(olena, `/recipe ${reel}`))?._tag, "ImportLink")
    const mention = command(inGroup(olena, `@${bot.username} why salt?`))
    assert.strictEqual(mention?._tag === "Ask" ? mention.text : "", "why salt?")
    const reply = inGroup(olena, "and pepper?", { reply_to_message: { from: { id: bot.id } } })
    assert.strictEqual(command(reply)?._tag, "Ask")
  })

  it("keeps the forum topic, and ignores a plain reply thread id", () => {
    const topic = routed(inGroup(olena, "/help", { message_thread_id: 7, is_topic_message: true }))
    assert.deepStrictEqual(Option.getOrUndefined(topic)?.threadId, Option.some(7))
    const thread = routed(inGroup(olena, "/help", { message_thread_id: 7 }))
    assert.deepStrictEqual(Option.getOrUndefined(thread)?.threadId, Option.none())
  })

  it("keeps a private chat's thread, with or without the topic flag", () => {
    for (const extra of [inThread(5), { message_thread_id: 5 }]) {
      assert.deepStrictEqual(Option.getOrUndefined(routed(message(olena, "hi", extra)))?.threadId, Option.some(5))
    }
    const button = tap(olena, "u:3f1c6a3e-8a6e-4d4b-9a57-0f6c1b7a2d10", undefined, inThread(5))
    assert.deepStrictEqual(Option.getOrUndefined(routed(button))?.threadId, Option.some(5))
  })

  it("imports the largest rendition of a photo, in a group only when addressed", () => {
    const photo = [
      { file_id: "small", width: 90, height: 90 },
      { file_id: "large", width: 900, height: 900 }
    ]
    const extra = { text: undefined, photo }
    const own = command(message(olena, "", extra))
    assert.strictEqual(own?._tag === "ImportPhoto" ? own.fileId : "", "large")
    assert.isUndefined(command(inGroup(olena, "", extra)))
    assert.strictEqual(command(inGroup(olena, "", { ...extra, caption: "/recipe" }))?._tag, "ImportPhoto")
  })

  it("ignores bots, channels and buttons it did not make", () => {
    assert.isUndefined(command(message({ ...petro, is_bot: true }, "/help")))
    assert.isUndefined(command(message(olena, "/help", { chat: { id: -1, type: "channel" } })))
    assert.isUndefined(command(tap(olena, "u:not-an-id")))
    assert.strictEqual(command(tap(olena, "u:3f1c6a3e-8a6e-4d4b-9a57-0f6c1b7a2d10"))?._tag, "Undo")
  })
})
