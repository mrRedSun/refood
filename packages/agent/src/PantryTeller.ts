import {
  type AgentCheckpointId,
  type ChatViewer,
  clipText,
  HouseholdContextSource,
  type HouseholdSnapshot,
  type Locale,
  mergePantryChanges,
  PantryChefUnavailable,
  type PantryItemChange,
  type PantryTell,
  PantryTold
} from "@refood/domain"
import { getPantryToolName, McpTools, pantryClearsMany, type Session, updatePantryToolName } from "@refood/mcp-server"
import { Context, Duration, Effect, Layer, Option, Schema } from "effect"
import { LanguageModel, Prompt, Toolkit } from "effect/ai"
import { randomUUID } from "node:crypto"
import { defaultTurnLimits, type TurnLimits } from "./AgentRuntime.ts"
import { diagnose } from "./Diagnosis.ts"
import { askModel, type ModelTools, modelTool, type ToolRequest } from "./ModelStep.ts"
import { pantryBlock } from "./PantryPrompt.ts"
import { quotingRule } from "./Quoting.ts"
import { pantryRules } from "./skills/pantry.ts"

// A Member's plain words outside a chat, such as "bought 10 eggs": one short run of the chef with
// the two Pantry tools and nothing else. No thread is read or saved, so each message stands alone.

export const tellInstructions = `You keep the Pantry of one refood Household: the food they have at home. The Member's message says what they bought, used or ran out of.
${pantryRules}
- The Member cannot answer you. After recording, write nothing, unless you left something out: then say what and why, or ask, in one short sentence in the Member's language. With nothing to record, answer in one short sentence.

${quotingRule}`

/** A chat turn's limits, tighter: a few changes need little of any of them. */
export const tellLimits: TurnLimits = {
  ...defaultTurnLimits,
  maxSteps: 4,
  maxToolCalls: 6,
  maxTokens: 60_000,
  maxOutputTokens: 6000,
  turnTimeout: Duration.seconds(45),
  toolTimeout: Duration.seconds(15)
}

const maxWords = 500

/** What is said when the chef changed nothing and wrote nothing. */
const nothingChanged: Readonly<Record<Locale, string>> = {
  en: "Nothing was changed. Say what you bought, used or ran out of.",
  uk: "Нічого не змінено. Напишіть, що ви купили, використали або що закінчилося."
}

const clearsTooMuch =
  "Refused: that empties more than ten foods at once, which needs the Member's confirmation. Nothing was changed. Tell them to do it on the Pantry screen or to ask in the chat."

const isInput = Schema.is(Schema.Record(Schema.String, Schema.Json))

const offered = new Set([getPantryToolName, updatePantryToolName])

/** One call's result as the model reads it. */
interface Answer {
  readonly isFailure: boolean
  readonly result: string
}

/** What the model said last and what its calls changed, as one run goes on. */
const hearing = () => {
  let words = ""
  const changed: PantryItemChange[] = []
  return {
    say: (text: string) => {
      words = text
    },
    record: (next: readonly PantryItemChange[]) => {
      changed.push(...next)
    },
    words: () => words,
    changed: (): readonly PantryItemChange[] => changed
  }
}

const refused = (result: string): Effect.Effect<Answer> => Effect.succeed({ isFailure: true, result })

export class PantryTeller extends Context.Service<
  PantryTeller,
  {
    /**
     * Records what the Member says in the Household's Pantry, as one AgentCheckpoint. A run that
     * fails after changing something still answers with what it changed, so it can be undone.
     */
    readonly tell: (viewer: ChatViewer, told: PantryTell) => Effect.Effect<PantryTold, PantryChefUnavailable>
  }
>()("@refood/agent/PantryTeller") {
  static readonly layerWith = (limits: TurnLimits) =>
    Layer.effect(
      PantryTeller,
      Effect.gen(function* () {
        const model = yield* LanguageModel.LanguageModel
        const tools = yield* McpTools
        const context = yield* HouseholdContextSource
        const definitions = tools.definitions.filter((tool) => offered.has(tool.name))
        const toolkit: Toolkit.WithHandler<ModelTools> = {
          tools: Object.fromEntries(definitions.map((tool) => [tool.name, modelTool(tool)])),
          handle: () => Effect.die(new Error("The loop resolves tool calls itself"))
        }
        const load = (viewer: ChatViewer): Effect.Effect<HouseholdSnapshot, PantryChefUnavailable> =>
          context.load(viewer).pipe(
            Effect.timeout(limits.toolTimeout),
            Effect.mapError(() => new PantryChefUnavailable())
          )

        /** Runs the model until it stops calling tools. What was said and changed lands in `heard`. */
        const converse = (session: Session, assembled: Prompt.Prompt, heard: ReturnType<typeof hearing>) =>
          Effect.gen(function* () {
            const modelSession = randomUUID()
            let prompt = assembled
            let tokens = 0
            let toolCalls = 0

            const run = (call: ToolRequest): Effect.Effect<Answer> => {
              if (!offered.has(call.name)) {
                return refused("There is no such tool.")
              }
              const input = call.params
              if (!isInput(input)) {
                return refused("The arguments are not a JSON object.")
              }
              if (call.name === updatePantryToolName && pantryClearsMany(input)) {
                return refused(clearsTooMuch)
              }
              return session.call(call.name, input).pipe(
                Effect.map((result) => {
                  heard.record(result.pantry ?? [])
                  return { isFailure: result.isError, result: JSON.stringify(result.content) }
                }),
                Effect.timeoutOrElse({
                  duration: limits.toolTimeout,
                  orElse: () => refused("The call timed out and may or may not have happened. Do not repeat it.")
                })
              )
            }

            for (let step = 1; step <= limits.maxSteps; step++) {
              let text = ""
              const answer = yield* askModel(
                {
                  model,
                  prompt,
                  toolkit,
                  sessionId: modelSession,
                  limits,
                  voice: {
                    length: () => text.length,
                    rewrite: (from, kept) => {
                      text = text.slice(0, from) + kept
                    },
                    say: (delta) =>
                      Effect.sync(() => {
                        text += delta
                      })
                  },
                  // After a change there is something to show, so ending with no words is an answer.
                  hasCards: () => heard.changed().length > 0,
                  holdText: false,
                  early: { name: "", handle: () => Effect.die(new Error("No tool runs early")) },
                  drafting: { begin: () => undefined, read: () => Effect.succeed(true) },
                  spent: (used) => {
                    tokens += used
                  }
                },
                step
              )
              // Only the last step's words answer the Member: earlier ones announce a call.
              heard.say(text.trim())
              toolCalls += answer.calls.length
              if (answer.calls.length === 0 || toolCalls > limits.maxToolCalls || tokens >= limits.maxTokens) {
                return
              }
              const results: Prompt.ToolMessagePartEncoded[] = []
              for (const call of answer.calls) {
                const { isFailure, result } = yield* run(call)
                results.push({ type: "tool-result", id: call.id, name: call.name, isFailure, result })
              }
              prompt = Prompt.concat(prompt, [
                {
                  role: "assistant",
                  content: answer.calls.map((call) => ({
                    type: "tool-call" as const,
                    id: call.id,
                    name: call.name,
                    params: call.params
                  }))
                },
                { role: "tool", content: results }
              ])
            }
          })

        const tell = Effect.fn("PantryTeller.tell")(function* (viewer: ChatViewer, told: PantryTell) {
          const { pantry } = yield* load(viewer)
          const language = told.locale === "uk" ? "Ukrainian" : "English"
          const prompt = Prompt.make([
            { role: "system", content: tellInstructions },
            {
              role: "system",
              content: `${pantryBlock(pantry)}\n\nThe Member's app is set to ${language}. Answer in the language they write in.`
            },
            { role: "user", content: told.text }
          ])
          const heard = hearing()
          const { failed, checkpoint } = yield* tools.turn({ ...viewer, locale: told.locale }, (session) =>
            converse(session, prompt, heard).pipe(
              Effect.timeout(limits.turnTimeout),
              Effect.as(false),
              Effect.catch((error) =>
                Effect.as(
                  Effect.logWarning("Telling the Pantry stopped", {
                    reason: error._tag === "Fault" ? error.detail : diagnose(error)
                  }),
                  true
                )
              ),
              Effect.flatMap((failed) =>
                Effect.map(session.recorded, (checkpoint: Option.Option<AgentCheckpointId>) => ({ failed, checkpoint }))
              )
            )
          )
          const words = clipText(heard.words(), maxWords, { ellipsis: "…" })
          if (Option.isNone(checkpoint)) {
            if (failed) {
              yield* new PantryChefUnavailable()
            }
            return PantryTold.cases.Unchanged.make({ words: words === "" ? nothingChanged[told.locale] : words })
          }
          const { pantry: items } = yield* load(viewer).pipe(Effect.orDie)
          return PantryTold.cases.Changed.make({
            checkpointId: checkpoint.value,
            items,
            changed: mergePantryChanges(heard.changed()),
            words: words === "" || failed ? Option.none() : Option.some(words)
          })
        })

        return PantryTeller.of({ tell })
      })
    )

  static readonly layer = PantryTeller.layerWith(tellLimits)
}
