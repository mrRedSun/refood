import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { ChatMessage, TurnPayload } from "../src/index.ts"

const photo = "00000000-0000-4000-8000-0000000000f1"

describe("messages with photos", () => {
  it("reads a message stored before photos as one without any", () => {
    const stored = {
      author: "member",
      text: "Hi",
      at: "2026-12-01T00:00:00Z",
      holdsImported: false,
      cards: []
    }
    assert.deepStrictEqual(Schema.decodeUnknownSync(ChatMessage)(stored).photos, [])
  })

  it("sends words, photos or both, and never nothing", () => {
    const decode = Schema.decodeUnknownOption(TurnPayload)
    assert.isTrue(Option.isSome(decode({ message: "Hi", locale: "en" })))
    assert.isTrue(Option.isSome(decode({ message: "  ", photos: [photo], locale: "en" })))
    for (const refused of [
      { message: "  ", locale: "en" },
      { message: "", photos: [], locale: "en" },
      { message: "Hi", photos: [photo, photo], locale: "en" },
      { message: "Hi", photos: ["../secret"], locale: "en" }
    ]) {
      assert.isTrue(Option.isNone(decode(refused)), JSON.stringify(refused))
    }
  })
})
