import { Option, Result, Schema } from "effect"
import { AiError, type Prompt, type Response, Tool, type LanguageModel } from "effect/ai"
import { Base64 } from "effect/encoding"

// The OpenAI-compatible chat completions format, as pure conversions to and from `effect/ai`.

export const wireError = (reason: AiError.AiErrorReason): AiError.AiError =>
  AiError.make({ module: "LlmProvider", method: "chatCompletions", reason })

export const invalidResponse = (description: string): AiError.AiError =>
  wireError(new AiError.InvalidOutputError({ description }))

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

type ContentPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image_url"; readonly image_url: { readonly url: string } }
  | { readonly type: "video_url"; readonly video_url: { readonly url: string } }

interface WireToolCall {
  readonly id: string
  readonly type: "function"
  readonly function: { readonly name: string; readonly arguments: string }
}

export type WireMessage =
  | { readonly role: "system"; readonly content: string }
  | { readonly role: "user"; readonly content: readonly ContentPart[] }
  | { readonly role: "assistant"; readonly content: string | null; readonly tool_calls?: readonly WireToolCall[] }
  | { readonly role: "tool"; readonly tool_call_id: string; readonly content: string }

const dataUrl = (part: Prompt.FilePart): string => {
  const { data, mediaType } = part
  if (data instanceof URL) {
    return data.href
  }
  if (typeof data === "string") {
    return /^(?:data:|https:)/u.test(data) ? data : `data:${mediaType};base64,${data}`
  }
  return `data:${mediaType};base64,${Base64.encode(data)}`
}

const userPart = (part: Prompt.UserMessagePart): Result.Result<ContentPart, AiError.AiError> => {
  if (part.type === "text") {
    return Result.succeed({ type: "text", text: part.text })
  }
  if (part.mediaType.startsWith("image/")) {
    return Result.succeed({ type: "image_url", image_url: { url: dataUrl(part) } })
  }
  if (part.mediaType.startsWith("video/")) {
    return Result.succeed({ type: "video_url", video_url: { url: dataUrl(part) } })
  }
  return Result.fail(
    wireError(new AiError.InvalidRequestError({ description: "Only text, image and video input is supported" }))
  )
}

const asText = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value))

/** Arguments the model wrote badly are sent back as an empty object, which every provider accepts. */
const argumentsOf = (params: unknown): string =>
  JSON.stringify(typeof params === "object" && params !== null ? params : {})

const messagesOf = (message: Prompt.Message): Result.Result<readonly WireMessage[], AiError.AiError> => {
  switch (message.role) {
    case "system":
      return Result.succeed([{ role: "system", content: message.content }])
    case "user": {
      const parts: ContentPart[] = []
      for (const part of message.content) {
        const converted = userPart(part)
        if (Result.isFailure(converted)) {
          return Result.fail(converted.failure)
        }
        parts.push(converted.success)
      }
      return Result.succeed([{ role: "user", content: parts }])
    }
    case "assistant": {
      const text = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("")
      const calls = message.content.flatMap((part): readonly WireToolCall[] =>
        part.type === "tool-call"
          ? [{ id: part.id, type: "function", function: { name: part.name, arguments: argumentsOf(part.params) } }]
          : []
      )
      const content = text === "" ? null : text
      return Result.succeed([
        calls.length === 0 ? { role: "assistant", content } : { role: "assistant", content, tool_calls: calls }
      ])
    }
    case "tool":
      return Result.succeed(
        message.content.flatMap((part): readonly WireMessage[] =>
          part.type === "tool-result" ? [{ role: "tool", tool_call_id: part.id, content: asText(part.result) }] : []
        )
      )
  }
}

const wireMessages = (prompt: Prompt.Prompt): Result.Result<readonly WireMessage[], AiError.AiError> => {
  const messages: WireMessage[] = []
  for (const message of prompt.content) {
    const converted = messagesOf(message)
    if (Result.isFailure(converted)) {
      return Result.fail(converted.failure)
    }
    messages.push(...converted.success)
  }
  return Result.succeed(messages)
}

const wireToolChoice = (choice: LanguageModel.ToolChoice<string>): unknown => {
  if (typeof choice === "string") {
    return choice
  }
  // A `oneOf` choice has already narrowed the tools that are sent.
  return "tool" in choice ? { type: "function", function: { name: choice.tool } } : (choice.mode ?? "auto")
}

/**
 * The request body without the model, which each endpoint adds. A JSON response is asked for with
 * `json_object` and the schema in a system message, which GLM and other compatible APIs accept.
 */
export const requestBody = (
  options: LanguageModel.ProviderOptions,
  settings: { readonly maxTokens: number }
): Result.Result<Readonly<Record<string, unknown>>, AiError.AiError> =>
  Result.map(wireMessages(options.prompt), (messages) => {
    const format = options.responseFormat
    const schemaNote: readonly WireMessage[] =
      format.type === "json"
        ? [
            {
              role: "system",
              content: `Answer with one JSON object named ${format.objectName} that matches this JSON Schema, and nothing else:\n${JSON.stringify(Tool.getJsonSchemaFromSchema(format.schema))}`
            }
          ]
        : []
    return {
      messages: [...schemaNote, ...messages],
      max_tokens: settings.maxTokens,
      ...(format.type === "json" ? { response_format: { type: "json_object" } } : {}),
      ...(options.tools.length === 0
        ? {}
        : {
            tools: options.tools.map((tool) => ({
              type: "function",
              function: {
                name: String(tool.name),
                description: Tool.getDescription(tool) ?? "",
                parameters: Tool.getJsonSchema(tool)
              }
            })),
            tool_choice: wireToolChoice(options.toolChoice)
          })
    }
  })

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

const optional = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema))

const WireUsage = Schema.Struct({
  prompt_tokens: optional(Schema.Int),
  completion_tokens: optional(Schema.Int),
  prompt_tokens_details: optional(Schema.Struct({ cached_tokens: optional(Schema.Int) }))
})
type WireUsage = typeof WireUsage.Type

export const Chunk = Schema.Struct({
  choices: optional(
    Schema.Array(
      Schema.Struct({
        delta: optional(
          Schema.Struct({
            content: optional(Schema.String),
            tool_calls: optional(
              Schema.Array(
                Schema.Struct({
                  index: Schema.Int,
                  id: optional(Schema.String),
                  function: optional(
                    Schema.Struct({ name: optional(Schema.String), arguments: optional(Schema.String) })
                  )
                })
              )
            )
          })
        ),
        finish_reason: optional(Schema.String)
      })
    )
  ),
  usage: optional(WireUsage),
  error: optional(Schema.Struct({ message: optional(Schema.String) }))
})
export type Chunk = typeof Chunk.Type

export const Completion = Schema.Struct({
  choices: Schema.NonEmptyArray(
    Schema.Struct({
      message: Schema.Struct({
        content: optional(Schema.String),
        tool_calls: optional(
          Schema.Array(
            Schema.Struct({
              id: Schema.String,
              function: Schema.Struct({ name: Schema.String, arguments: Schema.String })
            })
          )
        )
      }),
      finish_reason: optional(Schema.String)
    })
  ),
  usage: optional(WireUsage)
})
export type Completion = typeof Completion.Type

const finishReason = (reason: string): Response.FinishReason => {
  switch (reason) {
    case "stop":
    case "length":
      return reason
    case "tool_calls":
      return "tool-calls"
    case "content_filter":
      return "content-filter"
    default:
      return "other"
  }
}

const usageOf = (usage: WireUsage | undefined): typeof Response.Usage.Encoded => {
  const input = usage?.prompt_tokens ?? undefined
  const output = usage?.completion_tokens ?? undefined
  const cached = usage?.prompt_tokens_details?.cached_tokens ?? undefined
  return {
    inputTokens: {
      total: input,
      uncached: input === undefined ? undefined : input - (cached ?? 0),
      cacheRead: cached,
      cacheWrite: undefined
    },
    outputTokens: { total: output, text: undefined, reasoning: undefined }
  }
}

/** Arguments that are not JSON are passed on as the text they are, which no tool accepts. */
const parseArguments = (text: string): unknown =>
  Option.getOrElse(
    Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(text === "" ? "{}" : text),
    () => text
  )

export const completionParts = (completion: Completion): Response.PartEncoded[] => {
  const [choice] = completion.choices
  const text = choice.message.content ?? ""
  return [
    ...(text === "" ? [] : [{ type: "text" as const, text }]),
    ...(choice.message.tool_calls ?? []).map((call) => ({
      type: "tool-call" as const,
      id: call.id,
      name: call.function.name,
      params: parseArguments(call.function.arguments)
    })),
    {
      type: "finish" as const,
      reason: finishReason(choice.finish_reason ?? "stop"),
      usage: usageOf(completion.usage ?? undefined)
    }
  ]
}

interface PendingCall {
  readonly id: string
  readonly name: string
  readonly arguments: string
}

export interface StreamState {
  readonly textOpen: boolean
  readonly calls: ReadonlyMap<number, PendingCall>
  readonly finish: string | undefined
  readonly usage: WireUsage | undefined
}

export const initialStreamState: StreamState = {
  textOpen: false,
  calls: new Map(),
  finish: undefined,
  usage: undefined
}

const textId = "text"

/** Folds one chunk into the state, giving the text that can be shown at once. */
export const stepStream = (
  state: StreamState,
  chunk: Chunk
): readonly [StreamState, readonly Response.StreamPartEncoded[]] => {
  const [choice] = chunk.choices ?? []
  const parts: Response.StreamPartEncoded[] = []
  const content = choice?.delta?.content ?? ""
  if (content !== "") {
    if (!state.textOpen) {
      parts.push({ type: "text-start", id: textId })
    }
    parts.push({ type: "text-delta", id: textId, delta: content })
  }
  const calls = new Map(state.calls)
  for (const delta of choice?.delta?.tool_calls ?? []) {
    const known = calls.get(delta.index) ?? { id: "", name: "", arguments: "" }
    calls.set(delta.index, {
      id: known.id === "" ? (delta.id ?? "") : known.id,
      name: known.name === "" ? (delta.function?.name ?? "") : known.name,
      arguments: known.arguments + (delta.function?.arguments ?? "")
    })
  }
  return [
    {
      textOpen: state.textOpen || content !== "",
      calls,
      finish: choice?.finish_reason ?? state.finish,
      usage: chunk.usage ?? state.usage
    },
    parts
  ]
}

/**
 * The parts that end a stream. A stream that stopped without a finish reason was cut off, and a
 * tool call from a cut-off answer is never run: its arguments may be incomplete.
 */
export const endStream = (
  state: StreamState
): Result.Result<readonly Response.StreamPartEncoded[], AiError.AiError> => {
  if (state.finish === undefined) {
    return Result.fail(invalidResponse("The stream ended before the answer finished"))
  }
  const reason = finishReason(state.finish)
  const complete = reason !== "length" && reason !== "content-filter"
  const calls = complete
    ? [...state.calls.entries()].sort(([left], [right]) => left - right).map(([, call]) => call)
    : []
  if (calls.some((call) => call.id === "" || call.name === "")) {
    return Result.fail(invalidResponse("A tool call came without an id or a name"))
  }
  return Result.succeed([
    ...(state.textOpen ? [{ type: "text-end" as const, id: textId }] : []),
    ...calls.map((call) => ({
      type: "tool-call" as const,
      id: call.id,
      name: call.name,
      params: parseArguments(call.arguments)
    })),
    { type: "finish" as const, reason, usage: usageOf(state.usage) }
  ])
}

// ---------------------------------------------------------------------------
// Failures
// ---------------------------------------------------------------------------

const quotaWords = /usage limit|quota|insufficient (?:balance|credit)|limit (?:reached|exceeded)/iu

/** Names why the provider refused. The body is only read, never kept, so it can't reach a log. */
export const refusal = (status: number, body: string): AiError.AiError => {
  const exhausted = status === 402 || (status >= 400 && status < 500 && quotaWords.test(body))
  return wireError(
    exhausted ? new AiError.QuotaExhaustedError({}) : AiError.reasonFromHttpStatus({ status, description: "Refused" })
  )
}

const transient: ReadonlySet<AiError.AiErrorReason["_tag"]> = new Set([
  "RateLimitError",
  "InternalProviderError",
  "NetworkError"
])

/** A rate limit, a server error or a lost connection, which a retry may get past. */
export const isTransient = (error: AiError.AiError): boolean => transient.has(error.reason._tag)

/** Whether the fallback endpoint should be asked instead: a transient failure or a used-up quota. */
export const isFailoverable = (error: AiError.AiError): boolean =>
  isTransient(error) || error.reason._tag === "QuotaExhaustedError"
