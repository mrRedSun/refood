/**
 * Opt-in check of Silpo's live tool schemas against the pins in packages/silpo (ADR 0004). It is
 * not part of `pnpm check` and only lists tools; it never calls one.
 *
 * Run with a Silpo access token from your own connection, kept out of the shell history:
 *
 *   read -rs SILPO_LIVE_ACCESS_TOKEN && export SILPO_LIVE_ACCESS_TOKEN && pnpm silpo:live-tools
 *
 * It prints every listed tool with its hash, marks the allowlisted ones whose pin no longer
 * matches, and exits with status 1 when any allowlisted tool is missing or changed.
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
  const tools = yield* inspectLiveTools(http, SILPO_MCP_URL, Redacted.make(token))
  for (const tool of tools) {
    const status = Option.match(tool.method, {
      onNone: () => "not allowlisted",
      onSome: (method) => `${method}: ${tool.matchesPin ? "matches its pin" : "CHANGED"}`
    })
    yield* Effect.log(`${tool.name}  ${tool.hash}  ${status}`)
  }
  const listed = new Set(tools.filter((tool) => tool.matchesPin).map((tool) => tool.name))
  const failing = Object.entries(SILPO_TOOL_ALLOWLIST).filter(([, allowed]) => !listed.has(allowed.name))
  for (const [method, allowed] of failing) {
    yield* Effect.logWarning(`${method} (${allowed.name}) is missing or changed; it will be refused.`)
  }
  return failing.length === 0 ? 0 : 1
}).pipe(Effect.provide(FetchHttpClient.layer))

process.exitCode = await Effect.runPromise(program)
