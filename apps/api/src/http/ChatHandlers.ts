import { AgentRuntime, AskChef } from "@refood/agent"
import { ChatThreadRepository, type HouseholdScope, SuggestionStore } from "@refood/db"
import { ChefEvent, type ChefQuestionPayload, CurrentMember, HouseholdContextSource, RefoodApi } from "@refood/domain"
import { Effect, Stream } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { householdScope } from "./HouseholdScope.ts"
import { RecipeAccess, view } from "./RecipeHandlers.ts"
import { revisionState } from "./Revisions.ts"

/** The most messages a thread shows. */
const maxMessages = 200

/**
 * Chat threads, turns and Ask Chef for the signed-in Member. A turn lives as long as its response:
 * when the browser goes away, the stream closes, which interrupts the turn, and the runtime still
 * keeps what was said and closes the checkpoint.
 */
export const ChatHandlers = HttpApiBuilder.group(
  RefoodApi,
  "chat",
  Effect.fn(function* (handlers) {
    const threads = yield* ChatThreadRepository
    const agent = yield* AgentRuntime
    const chef = yield* AskChef
    const recipes = yield* RecipeAccess
    const context = yield* HouseholdContextSource
    const suggestions = yield* SuggestionStore

    const viewer = Effect.flatMap(Effect.service(CurrentMember), householdScope)

    const failed = (reason: "notFound" | "unavailable") =>
      Effect.succeed(Stream.make(ChefEvent.cases.Failed.make({ reason })))

    const ask = (scope: HouseholdScope["Service"], asked: ChefQuestionPayload) =>
      Effect.gen(function* () {
        const { content } = yield* revisionState(yield* recipes.forScope(scope), asked.recipeId, asked.revisionId)
        if (asked.step >= content.steps.length) {
          return yield* failed("notFound")
        }
        // Without the allergies of those eating there is no safe answer, so failing to read them ends it.
        const household = yield* context.load(scope)
        return chef.ask({
          content,
          step: asked.step,
          servings: asked.servings,
          locale: asked.locale,
          question: asked.question,
          food: household.members.map((member) => member.food)
        })
      }).pipe(
        Effect.catchTags({
          NotFound: () => failed("notFound"),
          RevisionNotFound: () => failed("notFound"),
          RevisionPurged: () => failed("notFound"),
          HouseholdContextUnavailable: () => failed("unavailable")
        })
      )

    return handlers
      .handle("threads", () =>
        Effect.flatMap(viewer, threads.list).pipe(Effect.catchTag("ChatStoreUnavailable", Effect.die))
      )
      .handle("createThread", () =>
        Effect.flatMap(viewer, threads.createNew).pipe(Effect.catchTag("ChatStoreUnavailable", Effect.die))
      )
      .handle("messages", ({ params }) =>
        Effect.flatMap(viewer, (scope) => threads.messages(scope, params.id, maxMessages)).pipe(
          Effect.catchTag("ChatStoreUnavailable", Effect.die)
        )
      )
      .handle("share", ({ params, payload }) =>
        Effect.flatMap(viewer, (scope) => threads.setShared(scope, params.id, payload.shared)).pipe(
          Effect.catchTag("ChatStoreUnavailable", Effect.die)
        )
      )
      .handle("turn", ({ params, payload }) =>
        Effect.map(viewer, (scope) =>
          agent.run({ viewer: scope, threadId: params.id, message: payload.message, locale: payload.locale })
        )
      )
      .handle("apply", ({ payload }) => Effect.map(viewer, (scope) => agent.apply(scope, payload)))
      .handle("saveSuggestion", ({ params }) =>
        Effect.gen(function* () {
          const saved = yield* suggestions.save(yield* viewer, params.cardId)
          return { recipe: view(saved.recipe), checkpointId: saved.checkpointId }
        })
      )
      .handle("chef", ({ payload }) => Effect.flatMap(viewer, (scope) => ask(scope, payload)))
  })
)
