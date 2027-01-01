import type { AgentEvent, AgentFailure, ChatThreadId, DishChange, Locale } from "@refood/domain"
import { Data, type Effect } from "effect"
import type { Prompt } from "effect/ai"
import type { TurnLimits } from "./AgentRuntime.ts"
import type { Drafting, ToolRequest, Voice } from "./ModelStep.ts"
import type { Limit } from "./TurnBudget.ts"

// The seam between a turn and the engine that answers it (docs/ARCHITECTURE.md, "Two engines"). An
// engine asks a model and passes its calls on; every rule about what a call may do sits behind
// `answer`, so no engine can go around it.

export type Outcome = "succeeded" | "failed" | "refused"

export interface ToolAnswer {
  readonly outcome: Outcome
  /** What the model reads. */
  readonly result: string
  readonly changes?: readonly DishChange[]
}

export interface PlacedAnswer extends ToolAnswer {
  /** Puts the cards of a call that only read on the turn, once the calls before it have. */
  readonly place?: Effect.Effect<void>
}

export interface SuggestionAnswer extends ToolAnswer {
  readonly refusedByChecks: boolean
}

export type Emit = (event: AgentEvent) => Effect.Effect<void>

/** Ends a turn early. It stays inside the runtime, which turns it into the `Failed` element. */
export class TurnStopped extends Data.TaggedError("TurnStopped")<{
  readonly reason: AgentFailure
  /** For the log only: codes and counts, never what was said or read. */
  readonly detail: string
}> {}

export const stop = (reason: AgentFailure, detail: string) => new TurnStopped({ reason, detail })

/**
 * What a turn has used of its limits. There is one for a turn, so an engine that takes over another's
 * work goes on from where it was.
 */
export interface Tally {
  /** Model calls started. */
  steps: number
  toolCalls: number
  /** Input and output over all model calls. */
  tokens: number
  /** What the latest model call took. */
  lastStepTokens: number
}

/** What a turn gives the engine that answers it. */
export interface TurnDesk {
  readonly threadId: ChatThreadId
  readonly locale: Locale
  /** The assembled prompt: refood's instructions, the Household, the thread and the Member's message. */
  readonly messages: readonly Prompt.MessageEncoded[]
  readonly limits: TurnLimits
  readonly tally: Tally
  /** Milliseconds since the turn's first model call could start. */
  readonly elapsed: Effect.Effect<number>
  /** Where the reply's words go. */
  readonly voice: Voice
  /** Whether the turn has shown a card. */
  readonly hasCards: () => boolean
  /** What is shown while a call's arguments are still being written. */
  readonly drafting: Drafting
  readonly emit: Emit
  /** Checks a suggested Recipe and shows its card. `shows` runs before anything reaches the Member. */
  readonly suggest: (callId: string, params: unknown, shows: () => void) => Effect.Effect<SuggestionAnswer>
  /** Whether a tool changes nothing, so its calls may run side by side. */
  readonly readsOnly: (tool: string) => boolean
  /** One call under the turn's rules. `early` holds suggestions already handled. */
  readonly answer: (call: ToolRequest, early: ReadonlyMap<string, SuggestionAnswer>) => Effect.Effect<PlacedAnswer>
  /** Whether a Recipe was refused by the checks since this was last asked. */
  readonly takeCorrecting: () => boolean
  /** Says words of refood's own as a paragraph of the reply. */
  readonly add: (words: string) => Effect.Effect<void>
  /** Says how far a cart being filled has got, when that changed. */
  readonly progress: Effect.Effect<void>
  /** Says that the turn had to stop before finishing. */
  readonly stopped: Effect.Effect<void>
  /** Ends the answer: it is whole, whatever it took to get there. */
  readonly conclude: Effect.Effect<void>
}

export type { Limit }
