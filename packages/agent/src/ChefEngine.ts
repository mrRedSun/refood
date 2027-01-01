import { Effect, Semaphore } from "effect"
import type { Prompt } from "effect/ai"
import type { ChefEngineChoice } from "./ChefEngineSettings.ts"
import type { ClaudeCode } from "./ClaudeCode.ts"
import { claudeAnswer, type ClaudeTool } from "./ClaudeEngine.ts"
import { type ClaudeFailure, fallbackNotice } from "./ClaudeFailure.ts"
import type { TurnDesk, TurnStopped } from "./Engine.ts"

// The engine a server's turns are answered with. Each Claude answer runs a process of its own, so
// only a few run at once.

/** How many Claude answers one server process runs side by side. */
export const claudeSessionsAtOnce = 4

export type ChefEngine = (desk: TurnDesk) => Effect.Effect<void, TurnStopped>

export const chefEngine = (
  choice: ChefEngineChoice,
  claude: ClaudeCode["Service"],
  tools: readonly ClaudeTool[],
  openCode: (desk: TurnDesk, done?: readonly Prompt.MessageEncoded[]) => Effect.Effect<void, TurnStopped>
): Effect.Effect<ChefEngine> => {
  if (choice._tag === "OpenCode") {
    return Effect.succeed((desk) => openCode(desk))
  }
  return Effect.map(Semaphore.make(claudeSessionsAtOnce), (sessions) => {
    const answer = claudeAnswer(claude, choice, tools)

    /** Says why Claude did not answer, and lets the other engine, after what Claude already did. */
    const fallBack = (desk: TurnDesk, failure: ClaudeFailure, done: readonly Prompt.MessageEncoded[]) =>
      Effect.logWarning("Claude could not answer", {
        cause: failure._tag,
        ...(failure._tag === "Broken" ? { detail: failure.detail } : {})
      }).pipe(Effect.andThen(desk.add(fallbackNotice(failure, desk.locale))), Effect.andThen(openCode(desk, done)))

    return (desk) =>
      sessions
        .withPermitsIfAvailable(1)(answer(desk))
        .pipe(
          Effect.flatMap((ran) => {
            if (ran._tag === "None") {
              return fallBack(desk, { _tag: "Busy" }, [])
            }
            const ending = ran.value
            return ending._tag === "Answered" ? Effect.void : fallBack(desk, ending.failure, ending.done)
          })
        )
  })
}
