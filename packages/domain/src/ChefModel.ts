import { Option, Schema } from "effect"

// Which Claude model the chef answers with, as the app's settings choose it. The server names its
// own in `REFOOD_CLAUDE_MODEL` and `REFOOD_CLAUDE_EFFORT`, which hold until someone chooses.

/** The Claude models the app's settings offer. */
export const ClaudeModel = Schema.Literals(["claude-sonnet-5-6", "claude-opus-5-6"])
export type ClaudeModel = typeof ClaudeModel.Type

export const ClaudeEffort = Schema.Literals(["low", "medium", "high", "xhigh"])
export type ClaudeEffort = typeof ClaudeEffort.Type

/** What was chosen, for the whole instance. */
export const ChefModelChoice = Schema.Struct({
  /** Null keeps the server's model, which need not be one the app offers. */
  model: Schema.NullOr(ClaudeModel),
  effort: ClaudeEffort
})
export type ChefModelChoice = typeof ChefModelChoice.Type

/** The model and effort a turn is asked with. */
export interface ChefModelInForce {
  readonly model: string
  readonly effort: ClaudeEffort
}

/** What was chosen, over the server's own. */
export const chefModelInForce = (server: ChefModelInForce, chosen: Option.Option<ChefModelChoice>): ChefModelInForce =>
  Option.match(chosen, {
    onNone: () => ({ model: server.model, effort: server.effort }),
    onSome: ({ effort, model }) => ({ model: model ?? server.model, effort })
  })
