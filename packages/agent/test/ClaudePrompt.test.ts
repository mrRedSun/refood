import { assert, describe, it } from "@effect/vitest"
import { claudePrompt } from "../src/ClaudePrompt.ts"

describe("the prompt Claude is given", () => {
  it("passes earlier messages as data and the new one as it is, photos included", () => {
    const { system, content } = claudePrompt([
      { role: "system", content: "You are the chef." },
      { role: "system", content: "Today is Friday." },
      { role: "user", content: "Suggest a soup" },
      { role: "assistant", content: [{ type: "text", text: "Borshch." }] },
      {
        role: "user",
        content: [
          { type: "text", text: "What is this?" },
          { type: "file", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) }
        ]
      }
    ])

    assert.strictEqual(system, "You are the chef.\n\nToday is Friday.")
    assert.strictEqual(content.length, 3)
    assert.include(
      content[0]?.type === "text" ? content[0].text : "",
      JSON.stringify([
        { from: "member", text: "Suggest a soup" },
        { from: "you", text: "Borshch." }
      ])
    )
    assert.deepStrictEqual(content.slice(1), [
      { type: "text", text: "What is this?" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } }
    ])
  })

  it("sends the photos of an earlier message again, beside the chat as data", () => {
    const { content } = claudePrompt([
      {
        role: "user",
        content: [
          { type: "text", text: "[Photo 1, photoId p1]" },
          { type: "file", mediaType: "image/webp", data: new Uint8Array([1, 2, 3]) },
          { type: "text", text: "What is this?" }
        ]
      },
      { role: "assistant", content: "A beetroot." },
      { role: "user", content: "How do I cook it?" }
    ])

    assert.deepStrictEqual(content.slice(1), [
      { type: "text", text: "Photos the Member sent earlier in this chat:" },
      { type: "text", text: "[Photo 1, photoId p1]" },
      { type: "image", source: { type: "base64", media_type: "image/webp", data: "AQID" } },
      { type: "text", text: "How do I cook it?" }
    ])
  })

  it("has no history block on a chat's first message", () => {
    assert.deepStrictEqual(claudePrompt([{ role: "user", content: "Hi" }]).content, [{ type: "text", text: "Hi" }])
  })
})
