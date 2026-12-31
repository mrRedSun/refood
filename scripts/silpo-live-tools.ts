/**
 * Opt-in check of Silpo's live tool schemas against the pins in packages/silpo (ADR 0004). It is
 * not part of `pnpm check` and only lists tools; it never calls one.
 *
 * Run with a Silpo access token from your own connection, kept out of the shell history:
 *
 *   read -rs SILPO_LIVE_ACCESS_TOKEN && export SILPO_LIVE_ACCESS_TOKEN && pnpm silpo:live-tools
 *
 * It prints the MCP protocol version it negotiated with Silpo, then every listed tool with its
 * hash and its definition as JSON (name, description and schemas), marks the allowlisted ones whose
 * pin no longer matches, and exits with status 1 when any allowlisted tool is missing or changed.
 */
import { Effect, Option, Redacted } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { inspectLiveTools, SILPO_MCP_URL, SILPO_TOOL_ALLOWLIST } from "../packages/silpo/src/index.ts"

const token = process.env["SILPO_LIVE_ACCESS_TOKEN"]

const program = Effect.gen(function* () {
  if (token === undefined || token.length === 0) {
    yield* Effect.logError("Set SILPO_LIVE_ACCESS_TOKEN to run the live check.")
    return 1
  }
  const http = yield* HttpClient.HttpClient
  const { protocolVersion, tools } = yield* inspectLiveTools(http, SILPO_MCP_URL, Redacted.make(token))
  yield* Effect.log(`MCP protocol version negotiated: ${protocolVersion}`)
  for (const tool of tools) {
    const status = Option.match(tool.method, {
      onNone: () => "not allowlisted",
      onSome: (method) => `${method}: ${tool.matchesPin ? "matches its pin" : "CHANGED"}`
    })
    yield* Effect.log(`${tool.name}  ${tool.hash}  ${status}\n${JSON.stringify(tool.definition, null, 2)}`)
  }
  const listed = new Set(tools.filter((tool) => tool.matchesPin).map((tool) => tool.name))
  const failing = Object.entries(SILPO_TOOL_ALLOWLIST).flatMap(([method, allowed]) =>
    listed.has(allowed.name) ? [] : [[method, allowed] as const]
  )
  for (const [method, allowed] of failing) {
    yield* Effect.logWarning(`${method} (${allowed.name}) is missing or changed; it will be refused.`)
  }
  if (Object.keys(SILPO_TOOL_ALLOWLIST).length === 0) {
    yield* Effect.logWarning("The allowlist is empty: no tool can be called until a reviewed tools/list fills it.")
  }
  return failing.length === 0 ? 0 : 1
}).pipe(Effect.provide(FetchHttpClient.layer))

process.exitCode = await Effect.runPromise(program)
