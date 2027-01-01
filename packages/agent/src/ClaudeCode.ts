import { type Options, query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import { Context, Layer } from "effect"

// The one door to the Claude Agent SDK, so that tests can put a scripted Claude behind it.

export interface ClaudeQuery {
  readonly prompt: AsyncIterable<SDKUserMessage>
  readonly options: Options
}

/** What the SDK answers with. Its messages come from another process, so they are parsed. */
export interface ClaudeRun extends AsyncIterable<unknown> {
  /** Ends the Claude Code process. */
  readonly close: () => void
}

export class ClaudeCode extends Context.Service<ClaudeCode, { readonly query: (params: ClaudeQuery) => ClaudeRun }>()(
  "@refood/agent/ClaudeCode"
) {
  static readonly layer = Layer.succeed(ClaudeCode, ClaudeCode.of({ query }))
}
