import { AgentEvent, type Locale } from "@refood/domain"
import { Effect, Option } from "effect"
import { type LanguageModel, Prompt, type Toolkit } from "effect/ai"
import { type Outcome, stop, type SuggestionAnswer, type TurnDesk, type TurnStopped } from "./Engine.ts"
import { askModel, type ModelTools, type StepRequest, type ToolRequest } from "./ModelStep.ts"
import { suggestToolName } from "./Suggestion.ts"
import { closingNote, grouped, type Limit, outOfTime, reachedLimit } from "./TurnBudget.ts"

// The engine over `effect/ai`'s `LanguageModel`: refood's own loop over an OpenAI-compatible model.

/** What ends an answer for which the model wrote no words at all, only cards. */
export const closingWords: Readonly<Record<Locale, string>> = {
  en: "Done.",
  uk: "Готово."
}

/** How many calls of one step that only read run at once. */
export const readsAtOnce = 4

export const notRun = "Not run: this turn has reached its limit."

/**
 * Answers a turn, going on after `done`: the calls another engine made and their results, which the
 * model reads as its own so that nothing is done twice.
 */
export const openCodeAnswer =
  (model: LanguageModel.LanguageModel, toolkit: Toolkit.WithHandler<ModelTools>) =>
  (desk: TurnDesk, done: readonly Prompt.MessageEncoded[] = []): Effect.Effect<void, TurnStopped> =>
    Effect.gen(function* () {
      const { limits, tally, voice } = desk

      /** One model call of the turn, with what it says streamed to the Member. */
      const ask = (
        prompt: Prompt.Prompt,
        step: number,
        offer: Pick<StepRequest<SuggestionAnswer>, "early" | "holdText" | "toolChoice">
      ) =>
        askModel(
          {
            model,
            prompt,
            toolkit,
            sessionId: desk.threadId,
            limits,
            voice,
            hasCards: desk.hasCards,
            ...offer,
            drafting: desk.drafting,
            spent: (used) => {
              tally.tokens += used
            }
          },
          step
        )

      /**
       * The last step, without tools: the chef says how far the turn got. When it says nothing,
       * or the call comes to nothing, refood says it.
       */
      const close = (prompt: Prompt.Prompt, step: number, limit: Limit) =>
        Effect.gen(function* () {
          yield* Effect.logInfo("A turn reached a limit", { limit, step, tokens: tally.tokens })
          const from = voice.length()
          const answered = yield* ask(Prompt.concat(prompt, [{ role: "system", content: closingNote }]), step, {
            toolChoice: "none",
            holdText: false,
            early: { name: "", handle: desk.suggest }
          }).pipe(
            Effect.as(true),
            Effect.catchTag("Fault", ({ detail, reason }) =>
              Effect.as(Effect.logWarning("The last step came to nothing", { reason, detail }), false)
            )
          )
          if (!answered || voice.length() === from) {
            yield* desk.stopped
          }
          yield* desk.conclude
        })

      let prompt = Prompt.concat(Prompt.make(desk.messages), Prompt.make(done))
      let overCallLimit = false
      for (let step = tally.steps + 1; ; step++) {
        const { lastStepTokens, tokens, toolCalls } = tally
        const limit = overCallLimit
          ? Option.some<Limit>("toolCalls")
          : reachedLimit({ step, toolCalls, tokens, lastStepTokens, elapsedMillis: yield* desk.elapsed }, limits)
        if (Option.isSome(limit)) {
          return yield* close(prompt, step, limit.value)
        }
        tally.steps = step
        const holdText = desk.takeCorrecting()
        const before = tally.tokens
        const { calls, early, text } = yield* ask(prompt, step, {
          holdText,
          early: { name: suggestToolName, handle: desk.suggest }
        }).pipe(Effect.mapError(({ detail, reason }) => stop(reason, detail)))
        tally.lastStepTokens = tally.tokens - before
        if (calls.length === 0) {
          if (voice.length() === 0) {
            yield* desk.add(closingWords[desk.locale])
          }
          return yield* desk.conclude
        }
        // All of a step's calls run, or none of them, so nothing is half asked for.
        overCallLimit = tally.toolCalls + calls.length > limits.maxToolCalls
        const results: Prompt.ToolMessagePartEncoded[] = []
        const result = (call: ToolRequest, outcome: Outcome, content: string) =>
          results.push({
            type: "tool-result",
            id: call.id,
            name: call.name,
            isFailure: outcome !== "succeeded",
            result: content
          })
        for (const group of grouped(calls, (call) => desk.readsOnly(call.name))) {
          if (overCallLimit || outOfTime(yield* desk.elapsed, limits)) {
            for (const call of group) {
              // A suggestion handled as it arrived is already on screen.
              const shown = early.get(call.id)
              result(call, shown?.outcome ?? "failed", shown?.result ?? notRun)
            }
            continue
          }
          for (const call of group) {
            yield* desk.emit(AgentEvent.cases.ToolStarted.make({ callId: call.id, tool: call.name }))
          }
          tally.toolCalls += group.length
          const answers = yield* Effect.forEach(
            group,
            (call) => Effect.map(desk.answer(call, early), (given) => ({ call, given })),
            { concurrency: readsAtOnce }
          )
          for (const { call, given } of answers) {
            const { changes, outcome, place } = given
            if (place !== undefined) {
              yield* place
            }
            yield* desk.emit(
              AgentEvent.cases.ToolFinished.make({
                callId: call.id,
                tool: call.name,
                outcome,
                ...(changes === undefined ? {} : { changes })
              })
            )
            result(call, outcome, given.result)
          }
          yield* desk.progress
        }
        prompt = Prompt.concat(prompt, [
          {
            role: "assistant",
            content: [
              ...(text === "" ? [] : [{ type: "text" as const, text }]),
              ...calls.map((call) => ({
                type: "tool-call" as const,
                id: call.id,
                name: call.name,
                params: call.params
              }))
            ]
          },
          { role: "tool", content: results }
        ])
      }
    })
