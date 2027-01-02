import { AgentRuntime, AskChef, RunningTurns, TurnLimiter, withinTurnLimits } from "@refood/agent"
import {
  ChatPhotoRepository,
  ChatThreadRepository,
  type HouseholdScope,
  PantryPhotoStore,
  WeekDraftStore,
  SuggestionStore
} from "@refood/db"
import {
  AgentEvent,
  type ChatCardId,
  type ChatHistoryMessage,
  type ChatMessage,
  ChatMessageId,
  type ChatThreadId,
  ChatThreadNotFound,
  ChefEvent,
  type ChefQuestionPayload,
  CurrentMember,
  FollowEvent,
  HouseholdContextSource,
  MediaNotFound,
  type PrepQuestionPayload,
  prepSecondsLeft,
  RefoodApi,
  type TurnPayload
} from "@refood/domain"
import { GuardedFetch } from "@refood/importer"
import {
  deleteChatPhotos,
  HouseholdData,
  keepChatPhoto,
  MediaStore,
  PlanningAccess,
  PlanningStore,
  productPhoto,
  readMealPrep
} from "@refood/mcp-server"
import { DateTime, Effect, Option, Semaphore, Stream } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { randomUUID } from "node:crypto"
import { ApiSettings } from "../Settings.ts"
import { householdScope } from "./HouseholdScope.ts"
import { RecipeAccess, view } from "./RecipeHandlers.ts"
import { revisionState } from "./Revisions.ts"
import { readUpload } from "./Upload.ts"

/** The most messages a thread shows. */
const maxMessages = 200

/** Product photos fetched from Silpo at once: a proposal's sheet asks for all of its own together. */
const productPhotosAtOnce = 6

/**
 * Chat threads, turns and Ask Chef for the signed-in Member. `RunningTurns` owns the turns and the
 * tapped changes, and a response only follows one, so they go on when the browser goes away. Who may
 * follow or stop a turn is decided here. Turns and questions run within the Member's share of the
 * model (`TurnLimiter`); one refused is a stream of its `Failed` element.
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
    const pantryPhotos = yield* PantryPhotoStore
    const weekDrafts = yield* WeekDraftStore
    const photos = { store: yield* MediaStore, records: yield* ChatPhotoRepository }
    const { maxImageBytes } = (yield* ApiSettings).media
    const data = yield* HouseholdData
    const fetcher = yield* GuardedFetch
    const productPhotos = yield* Semaphore.make(productPhotosAtOnce)
    const planning = yield* PlanningAccess
    const limiter = yield* TurnLimiter
    const turns = yield* RunningTurns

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
          onScreen: { _tag: "Recipe", content, step: asked.step, servings: asked.servings },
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

    const askAboutPrep = (scope: HouseholdScope["Service"], asked: PrepQuestionPayload) =>
      Effect.gen(function* () {
        const { mealPrep } = yield* Effect.provideService(
          readMealPrep(asked.mealPrepId),
          PlanningStore,
          yield* planning.forScope(scope)
        )
        const { content, progress, revisionId } = mealPrep
        if (revisionId !== asked.revisionId || asked.step >= content.steps.length) return yield* failed("notFound")
        const household = yield* context.load(scope)
        const now = yield* DateTime.now
        return chef.ask({
          onScreen: {
            _tag: "MealPrep",
            content,
            step: asked.step,
            cooking: progress.timers.flatMap((clock) => {
              const name = content.steps[clock.step]?.timer?.name
              return name === undefined ? [] : [{ name, minutesLeft: Math.ceil(prepSecondsLeft(clock, now) / 60) }]
            })
          },
          locale: asked.locale,
          question: asked.question,
          food: household.members.map((member) => member.food)
        })
      }).pipe(
        Effect.catchTags({
          MealPrepNotFound: () => failed("notFound"),
          HouseholdContextUnavailable: () => failed("unavailable")
        })
      )

    /** An answer within the Member's share of the model. */
    const limited = (scope: HouseholdScope["Service"], answer: Stream.Stream<ChefEvent>) =>
      withinTurnLimits(limiter, scope.memberId, answer, (reason) => ChefEvent.cases.Failed.make({ reason }))

    /**
     * The thread's messages, each change with where its Undo stands now. Only the owner changes a
     * thread, so the rest of the Household reads it without Undo.
     */
    const history = (
      scope: HouseholdScope["Service"],
      messages: readonly ChatMessage[],
      applying: ReadonlySet<ChatCardId>,
      owner: boolean
    ) =>
      Effect.gen(function* () {
        const ids = owner ? messages.flatMap((message) => message.changes.map((change) => change.checkpointId)) : []
        const store = yield* planning.forScope(scope)
        const standings = yield* store.checkpoints.standings(ids)
        return messages.map((message): ChatHistoryMessage => ({
          ...message,
          applying: message.cards.flatMap((card) => (applying.has(card.id) ? [card.id] : [])),
          changes: message.changes.flatMap((change) => {
            const standing = standings.get(change.checkpointId)
            return standing === undefined ? [] : [{ ...change, standing }]
          })
        }))
      })

    type Viewer = HouseholdScope["Service"]

    /** Lets only the thread's owner on. Anyone else is told what they would be of a thread that is not there. */
    const requireOwner = (scope: Viewer, id: ChatThreadId) =>
      Effect.flatMap(threads.get(scope, id), (thread) =>
        thread.memberId === scope.memberId ? Effect.void : Effect.fail(new ChatThreadNotFound())
      )

    /** The thread's running turn as its reader sees it. Undo is its owner's, as in `history`. */
    const followed = (scope: Viewer, id: ChatThreadId) =>
      Effect.map(
        turns.follow(id, scope.memberId),
        Option.map(({ events, turn }) => ({
          turn,
          events:
            turn.memberId === scope.memberId ? events : Stream.filter(events, (event) => event._tag !== "Checkpoint")
        }))
      )

    const turnFailed = AgentEvent.cases.Failed

    /** Starts the message's turn, or joins the one that runs for it, and answers with its events. */
    const startTurn = (scope: Viewer, threadId: ChatThreadId, asked: TurnPayload) =>
      Effect.gen(function* () {
        yield* requireOwner(scope, threadId)
        const messageId = asked.messageId ?? ChatMessageId.make(randomUUID())
        const photosSent = asked.photos ?? []
        if (yield* threads.holdsMessage(scope, threadId, messageId)) {
          // Sent before: its turn still runs, or its answer is stored.
          const running = yield* turns.follow(threadId, scope.memberId)
          return Option.isSome(running) && running.value.turn.messageId === messageId
            ? running.value.events
            : Stream.make(turnFailed.make({ reason: "messageRepeated" }))
        }
        const started = yield* turns.start(
          { threadId, memberId: scope.memberId, messageId, message: asked.message, photos: photosSent },
          withinTurnLimits(
            limiter,
            scope.memberId,
            agent.run({
              viewer: scope,
              threadId,
              messageId,
              message: asked.message,
              photos: photosSent,
              locale: asked.locale
            }),
            (reason) => turnFailed.make({ reason })
          )
        )
        switch (started._tag) {
          case "Busy":
            return Stream.make(turnFailed.make({ reason: "threadBusy" }))
          case "Running":
            return started.events
        }
      }).pipe(
        Effect.catchTags({
          ChatThreadNotFound: () => Effect.succeed(Stream.make(turnFailed.make({ reason: "threadNotFound" }))),
          ChatStoreUnavailable: () => Effect.succeed(Stream.make(turnFailed.make({ reason: "storageUnavailable" })))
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
        Effect.gen(function* () {
          const scope = yield* viewer
          const thread = yield* threads.get(scope, params.id)
          // Asked on both sides of the reading: a change that ends meanwhile may be missing from the messages.
          const before = yield* turns.applying
          const messages = yield* threads.messages(scope, params.id, maxMessages)
          const applying = new Set([...before, ...(yield* turns.applying)])
          return yield* history(scope, messages, applying, thread.memberId === scope.memberId)
        }).pipe(Effect.catchTag("ChatStoreUnavailable", Effect.die))
      )
      .handle("share", ({ params, payload }) =>
        Effect.gen(function* () {
          const scope = yield* viewer
          const thread = yield* threads.setShared(scope, params.id, payload.shared)
          if (!payload.shared) yield* turns.dismissOthers(params.id, scope.memberId)
          return thread
        }).pipe(Effect.catchTag("ChatStoreUnavailable", Effect.die))
      )
      .handle("removeThread", ({ params }) =>
        Effect.gen(function* () {
          const scope = yield* viewer
          yield* requireOwner(scope, params.id)
          // First, so that its reply is not written into a chat that is gone.
          yield* turns.stop(params.id, scope.memberId)
          yield* threads.remove(scope, params.id)
          yield* deleteChatPhotos(photos, params.id)
          return HttpServerResponse.empty({ status: 204 })
        }).pipe(Effect.catchTag("ChatStoreUnavailable", Effect.die))
      )
      .handle("proposalPhoto", ({ params }) =>
        Effect.gen(function* () {
          const scope = yield* viewer
          const { products } = yield* data.forScope(scope)
          const address = yield* products.proposedPhoto(scope.memberId, params.cardId, params.productId)
          const bytes = yield* Option.match(address, {
            onNone: () => Effect.succeedNone,
            onSome: (found) =>
              productPhotos.withPermit(Effect.provideService(productPhoto(found), GuardedFetch, fetcher))
          })
          return HttpServerResponse.uint8Array(yield* Effect.fromOption(bytes, () => new MediaNotFound()), {
            contentType: "image/webp",
            // A proposal's card never changes, so a browser may keep its photo for a day.
            headers: {
              "cache-control": "private, max-age=86400",
              vary: "cookie",
              "cross-origin-resource-policy": "same-origin"
            }
          })
        })
      )
      .handle("uploadPhoto", ({ payload }) =>
        Effect.gen(function* () {
          const scope = yield* viewer
          const bytes = yield* readUpload(payload, maxImageBytes)
          return { id: yield* keepChatPhoto(photos, scope, bytes) }
        })
      )
      .handle("turn", ({ params, payload }) => Effect.flatMap(viewer, (scope) => startTurn(scope, params.id, payload)))
      .handle("follow", ({ params }) =>
        Effect.gen(function* () {
          const scope = yield* viewer
          const running = yield* followed(scope, params.id)
          // Checked after taking hold of the turn, so that unsharing in between still ends the following.
          yield* threads.get(scope, params.id)
          return Option.match(running, {
            onNone: () => Stream.make<FollowEvent[]>(FollowEvent.cases.Idle.make({})),
            onSome: ({ events, turn: { message, messageId, photos } }) =>
              Stream.concat(
                Stream.make<FollowEvent[]>(FollowEvent.cases.Running.make({ messageId, message, photos })),
                Stream.map(events, (event) => FollowEvent.cases.Said.make({ event }))
              )
          })
        }).pipe(Effect.catchTag("ChatStoreUnavailable", Effect.die))
      )
      .handle("stop", ({ params, payload }) =>
        Effect.gen(function* () {
          const scope = yield* viewer
          yield* requireOwner(scope, params.id)
          yield* turns.stop(params.id, scope.memberId, payload.messageId)
          return HttpServerResponse.empty({ status: 204 })
        }).pipe(Effect.catchTag("ChatStoreUnavailable", Effect.die))
      )
      .handle("apply", ({ payload }) =>
        Effect.flatMap(viewer, (scope) => {
          const cardId = Option.fromUndefinedOr(payload.cardId)
          return turns.apply(
            cardId,
            scope.memberId,
            agent.apply(scope, { tool: payload.tool, input: payload.input }, cardId)
          )
        })
      )
      .handle("saveSuggestion", ({ params }) =>
        Effect.gen(function* () {
          const saved = yield* suggestions.save(yield* viewer, params.cardId)
          return { recipe: view(saved.recipe), checkpointId: saved.checkpointId }
        })
      )
      .handle("applyPantryPhoto", ({ params, payload }) =>
        Effect.flatMap(viewer, (scope) => pantryPhotos.apply(scope, params.cardId, payload))
      )
      .handle("applyWeekDraft", ({ params, payload }) =>
        Effect.flatMap(viewer, (scope) => weekDrafts.apply(scope, params.cardId, payload))
      )
      .handle("chef", ({ payload }) =>
        Effect.flatMap(viewer, (scope) => Effect.map(ask(scope, payload), (answer) => limited(scope, answer)))
      )
      .handle("chefMealPrep", ({ payload }) =>
        Effect.flatMap(viewer, (scope) => Effect.map(askAboutPrep(scope, payload), (answer) => limited(scope, answer)))
      )
  })
)
