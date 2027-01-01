import { AgentRuntime, diagnose, modelFailureOf, TurnLimiter, withinTurnLimits } from "@refood/agent"
import { ChangeContext, ChatThreadRepository, SuggestionStore } from "@refood/db"
import { AgentEvent, type CartUndo, ModelFailure, modelCauses, outageAnnotations } from "@refood/domain"
import { HouseholdData, MediaStore, PlanningAccess, PlanningStore, undo } from "@refood/mcp-server"
import { SilpoClient } from "@refood/silpo"
import { Effect, Layer, Option, Stream, Schema } from "effect"
import { LanguageModel } from "effect/ai"
import { AssistantUnavailable, CardPhotos, ChatAgent, CulinaryAssistant, HouseholdWrites } from "./Ports.ts"

/**
 * The agent the web app talks to, on a thread of the Member's per Telegram conversation. Its turns
 * run within the Member's share of the model, counted by this process.
 */
export const ChatAgentLive = Layer.effect(
  ChatAgent,
  Effect.gen(function* () {
    const runtime = yield* AgentRuntime
    const threads = yield* ChatThreadRepository
    const limiter = yield* TurnLimiter
    return ChatAgent.of({
      run: ({ actor, conversation, message, locale }) =>
        Stream.unwrap(
          threads.forConversation(actor, conversation).pipe(
            Effect.map((thread) =>
              withinTurnLimits(
                limiter,
                actor.memberId,
                runtime.run({ viewer: actor, threadId: thread.id, message, locale }),
                (reason) => AgentEvent.cases.Failed.make({ reason })
              )
            ),
            Effect.catchTag("ChatStoreUnavailable", () =>
              Effect.as(
                Effect.logWarning("A conversation's thread could not be read"),
                Stream.make(AgentEvent.cases.Failed.make({ reason: "storageUnavailable" }))
              )
            )
          )
        ),
      apply: runtime.apply,
      reset: (actor, conversation) =>
        threads
          .resetConversation(actor, conversation)
          .pipe(
            Effect.catchTag("ChatStoreUnavailable", () => Effect.fail(new AssistantUnavailable({ failure: undefined })))
          )
    })
  })
)

const cartWasRestored = (cart: CartUndo): boolean =>
  cart._tag === "Reversed" && cart.notRestored.length === 0 && cart.verified

/** The pictures the api and the bot keep on one volume. */
export const CardPhotosLive = Layer.effect(
  CardPhotos,
  Effect.map(Effect.service(MediaStore), (store) =>
    CardPhotos.of({ read: (actor, id) => store.read(actor.householdId, id, "full") })
  )
)

/** Saving and undoing as the web app does, each call scoped to the acting Member's Household. */
export const HouseholdWritesLive = Layer.effect(
  HouseholdWrites,
  Effect.gen(function* () {
    const data = yield* HouseholdData
    const planning = yield* PlanningAccess
    const silpo = yield* SilpoClient
    const suggestions = yield* SuggestionStore

    return HouseholdWrites.of({
      saveRecipe: (actor, content) =>
        Effect.gen(function* () {
          const { checkpoints, recipes } = yield* data.forScope(actor)
          const id = yield* checkpoints.open
          yield* recipes.create(content).pipe(
            // The bot saves only what an import read from outside.
            Effect.provideService(ChangeContext, { checkpoint: Option.some(id), origin: "outside" }),
            // Closed however the write ends, so what it changed can still be undone.
            Effect.ensuring(Effect.orDie(checkpoints.close(id, Option.none())))
          )
          return id
        }),
      saveSuggestion: (actor, cardId) =>
        suggestions.save(actor, cardId).pipe(
          Effect.map(({ checkpointId }) => ({ _tag: "Saved" as const, checkpointId })),
          Effect.catchTag("SuggestionNotFound", () => Effect.succeed({ _tag: "Gone" as const }))
        ),
      revert: (actor, checkpointId) =>
        Effect.gen(function* () {
          const store = yield* planning.forScope(actor)
          return yield* undo(checkpointId).pipe(
            Effect.map(({ cart }) =>
              Option.match(cart, {
                onNone: () => "undone" as const,
                onSome: (result) => (cartWasRestored(result) ? "undone" : "cartNotRestored")
              })
            ),
            Effect.catchTags({
              CheckpointNotFound: () => Effect.succeed("notFound" as const),
              CheckpointNotUndoable: () => Effect.succeed("alreadyUndone" as const),
              UndoConflict: () => Effect.succeed("changedSince" as const),
              UndoExpired: () => Effect.succeed("windowPassed" as const)
            }),
            Effect.provideService(PlanningStore, store),
            Effect.provideService(SilpoClient, silpo)
          )
        })
    })
  })
)

const culinaryPrompt =
  "You are a cooking assistant answering in a Telegram group. Answer general culinary questions briefly and in plain text, in the language asked for. You know nothing about any person or household in the chat and have no tools: if asked about someone's recipes, plans, diet, shopping or other private data, say that this is only available in a private chat with the bot."

/** Group questions on the configured model: one call, no tools, nothing but the question. */
export const CulinaryAssistantLive = Layer.effect(
  CulinaryAssistant,
  Effect.gen(function* () {
    const model = yield* LanguageModel.LanguageModel
    return CulinaryAssistant.of({
      answer: (question, locale) =>
        model
          .generateText({
            prompt: [
              { role: "system", content: `${culinaryPrompt}\nAnswer in ${locale === "uk" ? "Ukrainian" : "English"}.` },
              { role: "user", content: [{ type: "text", text: question }] }
            ],
            toolChoice: "none"
          })
          .pipe(
            Effect.map((response) => response.text),
            Effect.timeout("90 seconds"),
            Effect.catch((error) => {
              const told = error._tag === "AiError" ? modelFailureOf(error) : "modelSilent"
              const failure = Schema.is(ModelFailure)(told) ? modelCauses[told] : undefined
              return Effect.logWarning("A group question was not answered", {
                reason: diagnose(error),
                ...(failure === undefined ? {} : outageAnnotations("model", failure))
              }).pipe(Effect.andThen(Effect.fail(new AssistantUnavailable({ failure }))))
            })
          )
    })
  })
)
