import {
  CheckpointRepository,
  CheckpointRepositoryLive,
  ChangeContext,
  HouseholdScope,
  RecipeRepository,
  RecipeRepositoryLive
} from "@refood/db"
import { RecipeCatalogue } from "@refood/domain"
import { Effect, Layer, Option, Stream } from "effect"
import { LanguageModel } from "effect/ai"
import { SqlClient } from "effect/sql"
import { AgentEvent, AssistantUnavailable, ChatAgent, CulinaryAssistant, HouseholdWrites } from "./Ports.ts"

/** Saving and undoing on Postgres, each call scoped to the acting Member's Household. */
export const HouseholdWritesLive = Layer.effect(
  HouseholdWrites,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    // Built per call: the repositories take their Household from the scope they are built with.
    const scopedTo = (scope: Layer.Layer<HouseholdScope>) =>
      Layer.mergeAll(CheckpointRepositoryLive, RecipeRepositoryLive).pipe(
        Layer.provideMerge(Layer.merge(scope, Layer.succeed(SqlClient.SqlClient, sql)))
      )

    return HouseholdWrites.of({
      saveRecipe: (actor, content) =>
        Effect.gen(function* () {
          const checkpoints = yield* CheckpointRepository
          const recipes = yield* RecipeRepository
          const id = yield* checkpoints.open
          yield* recipes.create(content).pipe(
            Effect.provideService(ChangeContext, { checkpoint: Option.some(id) }),
            // Closed however the write ends, so what it changed can still be undone.
            Effect.ensuring(Effect.orDie(checkpoints.close(id, Option.none())))
          )
          return id
        }).pipe(Effect.provide(scopedTo(Layer.succeed(HouseholdScope, actor)), { local: true })),
      revert: (actor, checkpointId) =>
        Effect.gen(function* () {
          const checkpoints = yield* CheckpointRepository
          return yield* checkpoints.undo(checkpointId).pipe(
            // The bot has no Silpo client yet, so a cart change is reported rather than reversed.
            Effect.map((result) => (Option.isSome(result.cart) ? "cartNotRestored" : "undone")),
            Effect.catchTags({
              NotFound: () => Effect.succeed("notFound" as const),
              CheckpointNotUndoable: () => Effect.succeed("alreadyUndone" as const),
              UndoConflict: () => Effect.succeed("changedSince" as const),
              UndoWindowPassed: () => Effect.succeed("windowPassed" as const)
            })
          )
        }).pipe(Effect.provide(scopedTo(Layer.succeed(HouseholdScope, actor)), { local: true }))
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
            Effect.mapError(() => new AssistantUnavailable())
          )
    })
  })
)

/**
 * Stands in until packages/agent's `AgentRuntime` (issue #19) is merged: every turn says the
 * assistant is unavailable.
 */
export const UnwiredChatAgent = Layer.succeed(
  ChatAgent,
  ChatAgent.of({
    run: () => Stream.make(AgentEvent.cases.Failed.make({ reason: "modelUnavailable" })),
    apply: () => Stream.make(AgentEvent.cases.Failed.make({ reason: "actionFailed" })),
    reset: () => Effect.void
  })
)

/** Stands in until the Food.com catalogue (packages/db, pull request #34) is merged: no matches. */
export const EmptyRecipeCatalogue = Layer.succeed(
  RecipeCatalogue,
  RecipeCatalogue.of({ search: () => Effect.succeed([]) })
)
