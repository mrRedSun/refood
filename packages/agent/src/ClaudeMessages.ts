import { Option, Schema } from "effect"

// What refood reads of the Agent SDK's messages. They are written by another process, so each is
// parsed here, and one of a shape refood has no use for is `Other`.

export type ClaudeMessage =
  /** The session started, offering the model these tools. */
  | { readonly _tag: "Init"; readonly tools: readonly string[] }
  /** A model call starts. */
  | { readonly _tag: "MessageStart"; readonly inputTokens: number }
  | { readonly _tag: "ToolStart"; readonly index: number; readonly id: string; readonly name: string }
  | { readonly _tag: "ArgumentsDelta"; readonly index: number; readonly json: string }
  | { readonly _tag: "TextDelta"; readonly text: string }
  | { readonly _tag: "ThinkingDelta"; readonly text: string }
  | { readonly _tag: "MessageDelta"; readonly stopReason: Option.Option<string>; readonly outputTokens: number }
  | { readonly _tag: "MessageStop" }
  /** The account's allowance, as the SDK last heard of it. */
  | { readonly _tag: "Allowance"; readonly refused: boolean; readonly resetsAt: Option.Option<number> }
  /** The SDK is about to ask again after this failure. */
  | { readonly _tag: "Retrying"; readonly error: string }
  /** The SDK gave up on a model call. */
  | { readonly _tag: "Refused"; readonly error: string }
  | {
      readonly _tag: "Result"
      readonly subtype: string
      readonly failed: boolean
      readonly status: Option.Option<number>
    }
  | { readonly _tag: "Other" }

const other: ClaudeMessage = { _tag: "Other" }

const Count = Schema.optionalKey(Schema.NullOr(Schema.Finite))
const Usage = Schema.Struct({
  input_tokens: Count,
  cache_creation_input_tokens: Count,
  cache_read_input_tokens: Count,
  output_tokens: Count
})

const Delta = Schema.Union([
  Schema.Struct({ type: Schema.Literal("text_delta"), text: Schema.String }),
  Schema.Struct({ type: Schema.Literal("thinking_delta"), thinking: Schema.String }),
  Schema.Struct({ type: Schema.Literal("input_json_delta"), partial_json: Schema.String })
])

const Event = Schema.Union([
  Schema.Struct({ type: Schema.Literal("message_start"), message: Schema.Struct({ usage: Usage }) }),
  Schema.Struct({
    type: Schema.Literal("content_block_start"),
    index: Schema.Int,
    content_block: Schema.Struct({ type: Schema.Literal("tool_use"), id: Schema.String, name: Schema.String })
  }),
  Schema.Struct({
    type: Schema.Literal("content_block_delta"),
    index: Schema.Int,
    delta: Delta
  }),
  Schema.Struct({
    type: Schema.Literal("message_delta"),
    delta: Schema.Struct({ stop_reason: Schema.optionalKey(Schema.NullOr(Schema.String)) }),
    usage: Usage
  }),
  Schema.Struct({ type: Schema.Literal("message_stop") })
])

const Message = Schema.Union([
  Schema.Struct({ type: Schema.Literal("stream_event"), event: Event }),
  Schema.Struct({
    type: Schema.Literal("system"),
    subtype: Schema.Literal("init"),
    tools: Schema.Array(Schema.String)
  }),
  Schema.Struct({ type: Schema.Literal("system"), subtype: Schema.Literal("api_retry"), error: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("rate_limit_event"),
    rate_limit_info: Schema.Struct({ status: Schema.String, resetsAt: Schema.optionalKey(Schema.Finite) })
  }),
  Schema.Struct({ type: Schema.Literal("assistant"), error: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("result"),
    subtype: Schema.String,
    is_error: Schema.Boolean,
    api_error_status: Schema.optionalKey(Schema.NullOr(Schema.Finite))
  })
])

const decode = Schema.decodeUnknownOption(Message)

const tokensOf = (usage: typeof Usage.Type): number =>
  (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)

const deltaOf = (index: number, delta: typeof Delta.Type): ClaudeMessage => {
  switch (delta.type) {
    case "text_delta":
      return { _tag: "TextDelta", text: delta.text }
    case "thinking_delta":
      return { _tag: "ThinkingDelta", text: delta.thinking }
    case "input_json_delta":
      return { _tag: "ArgumentsDelta", index, json: delta.partial_json }
  }
}

const eventOf = (event: typeof Event.Type): ClaudeMessage => {
  switch (event.type) {
    case "message_start":
      return { _tag: "MessageStart", inputTokens: tokensOf(event.message.usage) }
    case "content_block_start":
      return { _tag: "ToolStart", index: event.index, id: event.content_block.id, name: event.content_block.name }
    case "content_block_delta":
      return deltaOf(event.index, event.delta)
    case "message_delta":
      return {
        _tag: "MessageDelta",
        stopReason: Option.fromNullishOr(event.delta.stop_reason),
        outputTokens: event.usage.output_tokens ?? 0
      }
    case "message_stop":
      return { _tag: "MessageStop" }
  }
}

const messageOf = (message: typeof Message.Type): ClaudeMessage => {
  switch (message.type) {
    case "stream_event":
      return eventOf(message.event)
    case "system":
      return message.subtype === "init"
        ? { _tag: "Init", tools: message.tools }
        : { _tag: "Retrying", error: message.error }
    case "rate_limit_event":
      return {
        _tag: "Allowance",
        refused: message.rate_limit_info.status === "rejected",
        resetsAt: Option.fromUndefinedOr(message.rate_limit_info.resetsAt)
      }
    case "assistant":
      return { _tag: "Refused", error: message.error }
    case "result":
      return {
        _tag: "Result",
        subtype: message.subtype,
        failed: message.is_error,
        status: Option.fromNullishOr(message.api_error_status)
      }
  }
}

export const readClaudeMessage = (message: unknown): ClaudeMessage =>
  Option.match(decode(message), { onNone: () => other, onSome: messageOf })
