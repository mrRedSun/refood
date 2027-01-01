import type { Options } from "@anthropic-ai/claude-agent-sdk"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js"
import { type Context, Effect, Layer, Option, Redacted, Schema, Stream } from "effect"
import { AiError, type Response } from "effect/ai"
import { ChefEngineSettings, ClaudeCode, type ClaudeQuery, type ClaudeSettings } from "../../src/index.ts"

// A scripted Claude in the Agent SDK's place. It plays one script per model call, as the scripted
// model of the other engine does, and does what Claude Code was seen to do with the options it is
// given: lists the tools of the in-process MCP server, streams the answer, then runs its calls over
// MCP, those that only read side by side and every other alone. No process is started and no
// network is reached.

export type ClaudeScript = Stream.Stream<Response.StreamPartEncoded, AiError.AiError>

export const claudeSettings: ClaudeSettings = {
  _tag: "Claude",
  baseUrl: Option.some("https://gateway.example.test"),
  apiKey: Option.some(Redacted.make("test-key-not-real")),
  model: "claude-sonnet-5-6",
  effort: "medium",
  path: "/usr/bin:/bin",
  caCertificates: Option.none()
}

export interface ClaudeRunSeen {
  readonly options: Options
  /** What the user message held. */
  readonly prompt: string
  /** The names the MCP server listed. */
  tools: readonly string[]
  /** What each call was answered with. */
  readonly results: { readonly name: string; readonly text: string; readonly isError: boolean }[]
  closed: boolean
}

/** What a script may do besides answering: hand the SDK messages of its own, as it does on a failure. */
export type ClaudeTurn = ClaudeScript | { readonly messages: readonly unknown[] }

const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown))

const errorCodes: Partial<Record<AiError.AiErrorReason["_tag"], string>> = {
  RateLimitError: "rate_limit",
  QuotaExhaustedError: "rate_limit",
  AuthenticationError: "authentication_failed"
}

/** The SDK's messages for a model call that failed. */
const refusedWith = (error: string, status: number): readonly unknown[] => [
  { type: "assistant", error },
  { type: "result", subtype: "success", is_error: true, api_error_status: status }
]

export const rateLimited = (resetsAt?: number): { readonly messages: readonly unknown[] } => ({
  messages: [
    {
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", ...(resetsAt === undefined ? {} : { resetsAt }) }
    }
  ]
})

export const tooManyRequests = { messages: refusedWith("rate_limit", 429) }
export const keyRefused = { messages: refusedWith("authentication_failed", 401) }
export const overloaded = { messages: refusedWith("overloaded", 529) }

const stream = (event: unknown) => ({ type: "stream_event", event })

export const fakeClaude = (scripts: readonly ClaudeTurn[], onCall?: (prompt: string) => void) => {
  const runs: ClaudeRunSeen[] = []
  let asked = 0

  const queryWith =
    (context: Context.Context<never>) =>
    ({ options, prompt }: ClaudeQuery) => {
      const seen: ClaudeRunSeen = { options, prompt: "", tools: [], results: [], closed: false }
      const aborted = new Promise<never>((_, reject) => {
        options.abortController?.signal.addEventListener("abort", () => {
          reject(new Error("Claude Code process aborted by user"))
        })
      })
      aborted.catch(() => undefined)

      async function* answer(): AsyncGenerator<unknown, void> {
        let said = ""
        for await (const message of prompt) {
          said += JSON.stringify(message.message.content)
        }
        Object.assign(seen, { prompt: said })
        const server = options.mcpServers?.["refood"]
        if (server?.type !== "sdk" || !("instance" in server)) {
          throw new Error("The engine offered no in-process server")
        }
        const [near, far] = InMemoryTransport.createLinkedPair()
        const client = new Client({ name: "claude", version: "1" })
        await server.instance.connect(far)
        await client.connect(near)
        const { tools } = await client.listTools()
        seen.tools = tools.map((tool) => tool.name)
        const reads = new Set(tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name))
        yield { type: "system", subtype: "init", tools: seen.tools.map((name) => `mcp__refood__${name}`) }
        let transcript = `${typeof options.systemPrompt === "string" ? options.systemPrompt : ""}\n${said}`

        for (let turn = 1; turn <= (options.maxTurns ?? 100); turn++) {
          onCall?.(transcript)
          const script = scripts[asked] ?? scripts.at(-1)
          asked += 1
          if (script === undefined) {
            throw new Error("No script")
          }
          if ("messages" in script) {
            yield* script.messages
            return
          }
          const calls: { readonly id: string; readonly name: string; readonly params: unknown }[] = []
          const parts = Stream.toAsyncIterableWith(script, context)[Symbol.asyncIterator]()
          const drafting = new Map<string, number>()
          let index = 0
          let started = false
          let stopReason = "end_turn"
          let tokens = 0
          try {
            while (true) {
              const next = await Promise.race([parts.next(), aborted])
              if (next.done === true) {
                break
              }
              const part = next.value
              if (!started) {
                started = true
                yield stream({ type: "message_start", message: { usage: { input_tokens: 0 } } })
              }
              const open = (id: string, name: string) => {
                index += 1
                drafting.set(id, index)
                return stream({
                  type: "content_block_start",
                  index,
                  content_block: { type: "tool_use", id, name: `mcp__refood__${name}` }
                })
              }
              const written = (id: string, json: string) =>
                stream({
                  type: "content_block_delta",
                  index: drafting.get(id) ?? 0,
                  delta: { type: "input_json_delta", partial_json: json }
                })
              if (part.type === "text-delta") {
                yield stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: part.delta } })
              } else if (part.type === "reasoning-delta") {
                yield stream({
                  type: "content_block_delta",
                  index: 0,
                  delta: { type: "thinking_delta", thinking: part.delta }
                })
              } else if (part.type === "tool-params-start") {
                yield open(part.id, part.name)
              } else if (part.type === "tool-params-delta") {
                yield written(part.id, part.delta)
              } else if (part.type === "tool-call") {
                // A call whose arguments were not scripted in pieces still opens its block.
                if (!drafting.has(part.id)) {
                  yield open(part.id, part.name)
                }
                calls.push({ id: part.id, name: part.name, params: part.params })
              } else if (part.type === "finish") {
                tokens = (part.usage.inputTokens.total ?? 0) + (part.usage.outputTokens.total ?? 0)
                stopReason =
                  part.reason === "length" ? "max_tokens" : part.reason === "tool-calls" ? "tool_use" : "end_turn"
              }
            }
          } catch (error) {
            if (!AiError.isAiError(error)) {
              throw error
            }
            const code = errorCodes[error.reason._tag] ?? "server_error"
            yield* refusedWith(code, code === "rate_limit" ? 429 : code === "authentication_failed" ? 401 : 500)
            return
          }
          yield stream({ type: "message_delta", delta: { stop_reason: stopReason }, usage: { output_tokens: tokens } })
          yield stream({ type: "message_stop" })

          // Claude Code answers a call to a tool it was not offered, or with no object, by itself.
          const run = calls.filter((call) => seen.tools.includes(call.name) && isRecord(call.params))
          if (calls.length === 0) {
            yield { type: "result", subtype: "success", is_error: false }
            return
          }
          const call = async ({ id, name, params }: (typeof calls)[number]) => {
            const result = CallToolResultSchema.parse(
              await client.callTool({
                name,
                arguments: isRecord(params) ? { ...params } : {},
                _meta: { "claudecode/toolUseId": id }
              })
            )
            const text = result.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
            return { name, text, isError: result.isError === true }
          }
          for (let at = 0; at < run.length;) {
            let end = at + 1
            while (reads.has(run[at]?.name ?? "") && reads.has(run[end]?.name ?? "")) {
              end += 1
            }
            seen.results.push(...(await Promise.race([Promise.all(run.slice(at, end).map(call)), aborted])))
            at = end
          }
          transcript += `\ntool-result ${JSON.stringify(seen.results)}`
        }
        yield { type: "result", subtype: "error_max_turns", is_error: true }
      }

      runs.push(seen)
      const messages = answer()
      return {
        [Symbol.asyncIterator]: () => messages,
        close: () => {
          seen.closed = true
        }
      }
    }

  return {
    runs,
    layer: Layer.merge(
      // The scripts run on the test's own services, its clock among them.
      Layer.effect(
        ClaudeCode,
        Effect.map(Effect.context(), (context) => ClaudeCode.of({ query: queryWith(context) }))
      ),
      Layer.succeed(ChefEngineSettings, claudeSettings)
    )
  }
}

/** The layers of a server on refood's own engine, which never reaches Claude. */
export const openCodeOnly = Layer.merge(
  ChefEngineSettings.openCode,
  Layer.succeed(
    ClaudeCode,
    ClaudeCode.of({
      query: () => {
        throw new Error("The OpenCode engine never starts Claude")
      }
    })
  )
)
