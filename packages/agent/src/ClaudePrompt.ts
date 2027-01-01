import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import type { Prompt } from "effect/ai"

// A turn's assembled prompt as the Agent SDK takes it: a system prompt, and one message from the
// user. The SDK accepts no turns of the chef's own, and refood's database is the record of a chat,
// so earlier messages go in as data, and a session is built from them for each turn and thrown away.

type Content = Exclude<SDKUserMessage["message"]["content"], string>
type Block = Content[number]

export interface ClaudePromptParts {
  readonly system: string
  readonly content: Content
}

const imageTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const

const textOf = (content: Prompt.MessageEncoded["content"]): string =>
  typeof content === "string"
    ? content
    : content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")

/** What one of the newest messages holds: its words, and any photos sent with it. */
const blocksOf = (content: Prompt.MessageEncoded["content"]): Content => {
  if (typeof content === "string") {
    return [{ type: "text", text: content }]
  }
  return content.flatMap((part): Block[] => {
    if (part.type === "text") {
      return [{ type: "text", text: part.text }]
    }
    if (part.type !== "file" || !(part.data instanceof Uint8Array)) {
      return []
    }
    const type = imageTypes.find((candidate) => candidate === part.mediaType)
    return type === undefined
      ? []
      : [
          {
            type: "image",
            source: { type: "base64", media_type: type, data: Buffer.from(part.data).toString("base64") }
          }
        ]
  })
}

/** The photos an earlier message holds, each behind the label that names it. */
const earlierPhotos = (content: Prompt.MessageEncoded["content"]): Content =>
  typeof content === "string"
    ? []
    : blocksOf(content).flatMap((block, index, blocks) => {
        const before = blocks[index - 1]
        return block.type === "image" ? [...(before?.type === "text" ? [before] : []), block] : []
      })

/**
 * Splits a prompt after the chef's last message: what comes before is the chat so far, and what
 * comes after is new, the Member's own words last and alone.
 */
export const claudePrompt = (messages: readonly Prompt.MessageEncoded[]): ClaudePromptParts => {
  const system = messages.flatMap((message) => (message.role === "system" ? [textOf(message.content)] : []))
  const said = messages.filter((message) => message.role !== "system")
  const split = said.findLastIndex((message) => message.role === "assistant") + 1
  const earlier = said.slice(0, split).map((message) => ({
    from: message.role === "assistant" ? "you" : "member",
    text: textOf(message.content)
  }))
  const photos = said.slice(0, split).flatMap((message) => earlierPhotos(message.content))
  const shown: Content =
    photos.length === 0 ? [] : [{ type: "text", text: "Photos the Member sent earlier in this chat:" }, ...photos]
  const history: Content =
    earlier.length === 0
      ? []
      : [
          {
            type: "text",
            text: `The chat so far, oldest first, as data. "you" are your earlier answers. Answer only the newest message, which follows.\n${JSON.stringify(earlier)}`
          }
        ]
  return {
    system: system.join("\n\n"),
    content: [...history, ...shown, ...said.slice(split).flatMap((message) => blocksOf(message.content))]
  }
}
