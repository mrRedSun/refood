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

  it("has no history block on a chat's first message", () => {
    assert.deepStrictEqual(claudePrompt([{ role: "user", content: "Hi" }]).content, [{ type: "text", text: "Hi" }])
  })
})
