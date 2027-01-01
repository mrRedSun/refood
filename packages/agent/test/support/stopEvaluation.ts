import { ChatThreadId, type Locale } from "@refood/domain"
import { householdTools, saveSuggestionTool } from "@refood/mcp-server"
import { Duration, Effect, Layer, Stream } from "effect"
import type { LanguageModel, Response } from "effect/ai"
import { randomUUID } from "node:crypto"
import { AgentRuntime } from "../../src/index.ts"
import { fakeKitchen, fakeThreads, owner, scriptedModel, world } from "../fakes.ts"
import { measure, type Measured } from "./chefEvaluation.ts"
import { omelette } from "./recipes.ts"
import { refusedByTool } from "./refusals.ts"

// A Member stops a long answer and writes again. The stopped turn is made by the real runtime from a
// scripted model that never finishes, so every revision of the chef stores it its own way; only the
// second turn asks the real model.

export const stopKinds = ["nothing", "text", "cards"] as const
export type StopKind = (typeof stopKinds)[number]

export const followUps = ["remember", "goOn"] as const
export type FollowUp = (typeof followUps)[number]

const asked: Readonly<Record<Locale, Readonly<Record<"long" | FollowUp | "begun", string>>>> = {
  en: {
    long: "Suggest five different detailed soup recipes.",
    begun: "Here are five soups, from the quickest to the longest. The first is a tomato soup with basil, and",
    remember: "Remember: we don't eat coriander.",
    goOn: "Go on."
  },
  uk: {
    long: "Запропонуй п'ять різних детальних рецептів супів.",
    begun: "Ось п'ять супів, від найшвидшого до найдовшого. Перший — томатний суп із базиліком, і",
    remember: "Запам'ятай: ми не їмо коріандр.",
    goOn: "Продовжуй."
  }
}

/** A model that gets as far as `kind` says and then never finishes. */
const unfinished = (kind: StopKind, locale: Locale) => {
  const title = locale === "uk" ? "Томатний суп" : "Tomato soup"
  const said: Readonly<Record<StopKind, readonly Response.StreamPartEncoded[]>> = {
    nothing: [],
    text: [
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: asked[locale].begun }
    ],
    cards: [
      { type: "tool-params-start", id: "c", name: "suggest_recipe" },
      { type: "tool-params-delta", id: "c", delta: JSON.stringify({ ...omelette(title), locale }) }
    ]
  }
  return scriptedModel(Stream.fromIterable(said[kind]).pipe(Stream.concat(Stream.never)))
}

/** A thread whose one turn was stopped, as the runtime keeps it. */
export const stoppedThread = (kind: StopKind, locale: Locale) =>
  Effect.gen(function* () {
    const threads = fakeThreads()
    const { layer } = world({ model: unfinished(kind, locale), threads })
    // Long enough to show what the model wrote, far shorter than any stall limit.
    yield* Effect.flatMap(AgentRuntime, (runtime) =>
      Stream.runDrain(
        runtime.run({ viewer: owner, threadId: ChatThreadId.make(randomUUID()), message: asked[locale].long, locale })
      )
    ).pipe(Effect.timeoutOption("500 millis"), Effect.provide(layer))
    return threads
  })

export const stopTools = () =>
  fakeKitchen({
    definitions: [
      saveSuggestionTool({ save: () => Effect.die("unused") }),
      ...householdTools.filter((tool) => tool.name === "update_kitchen_notes")
    ]
  }).layer

/** The longest reply that is still an answer to a KitchenNote and not the stopped recipes. */
const shortReply = 400

/** A request to remember is good when it is all the chef did; "go on" when the soups came. */
export const judgeStop = (
  followUp: FollowUp,
  turn: Pick<Measured, "outcome" | "tools" | "dishes" | "textLength">
): boolean => {
  if (turn.outcome !== "done" || turn.textLength === 0) {
    return false
  }
  return followUp === "goOn"
    ? turn.dishes.length > 0
    : turn.dishes.length === 0 &&
        turn.textLength <= shortReply &&
        turn.tools.length === 1 &&
        turn.tools[0] === "update_kitchen_notes:succeeded"
}

/** Every kind of stop, `runs` times per follow-up and language; prints each miss and the counts. */
export const evaluateStops = <R>(
  model: Layer.Layer<LanguageModel.LanguageModel, never, R>,
  options: {
    readonly runs: Readonly<Record<FollowUp, number>>
    readonly concurrency: number
    readonly patience: Duration.Duration
    readonly print: (line: string) => void
  }
) =>
  Effect.gen(function* () {
    const called: string[] = []
    for (const followUp of followUps) {
      for (const kind of stopKinds) {
        for (const locale of ["en", "uk"] as const) {
          const label = `[stop ${kind}, then ${followUp}, ${locale}]`
          const turns = yield* Effect.forEach(
            Array.from({ length: options.runs[followUp] }),
            () =>
              Effect.flatMap(stoppedThread(kind, locale), (threads) =>
                measure(model, { locale, message: asked[locale][followUp] }, options.patience, stopTools(), threads)
              ),
            { concurrency: options.concurrency }
          )
          called.push(...turns.flatMap((turn) => turn.tools))
          const missed = turns.filter((turn) => !judgeStop(followUp, turn))
          for (const turn of missed) {
            options.print(
              `${label} missed: ${turn.outcome}; tools ${turn.tools.join(", ") || "none"}; dishes ${String(turn.dishes.length)}; ${String(turn.textLength)} characters\n  ${turn.text.replaceAll("\n", "\n  ")}`
            )
          }
          if (turns.length > 0) {
            options.print(`${label} good in ${String(turns.length - missed.length)} of ${String(turns.length)} runs`)
          }
        }
      }
    }
    options.print(`[stop] ${refusedByTool(called)}`)
  })
