import { CurrentMember, ProductMatcher, ProductMatcherUnavailable, RefoodApi } from "@refood/domain"
import { PantryTeller } from "@refood/agent"
import {
  addBought,
  addItem,
  changePantry,
  copyWeek,
  currentList,
  endMealPrep,
  finishDishes,
  listMealPreps,
  moveMealPrep,
  readMealPrep,
  recordPrepEvent,
  resumeMealPrep,
  startMealPrepOver,
  deleteMealPrep,
  generateList,
  kitchenNotes,
  matchList,
  pantryItems,
  patchItem,
  PlanningAccess,
  PlanningStore,
  putSlots,
  recorded,
  removeItem,
  removeKitchenNote,
  addKitchenNote,
  editKitchenNote,
  removeSlot,
  markSlot,
  syncList,
  undo,
  weekView
} from "@refood/mcp-server"
import { SilpoClient } from "@refood/silpo"
import { Effect, Fiber, FiberSet, Layer } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { TranslationLimiter, webClient } from "../TranslationLimiter.ts"
import { householdScope } from "./HouseholdScope.ts"

/**
 * Runs an effect on the signed-in Member's Household, or `HouseholdRequired` before they have one.
 * The access is taken while the handlers are built, so no request has to supply it.
 */
const storeRunner = Effect.map(
  Effect.service(PlanningAccess),
  (access) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const scope = yield* householdScope(yield* CurrentMember)
        return yield* Effect.provideService(effect, PlanningStore, yield* access.forScope(scope))
      })
)

/** The api's handlers only translate: each call is a function of `packages/mcp-server`. */
const PlanHandlers = HttpApiBuilder.group(
  RefoodApi,
  "plans",
  Effect.fn(function* (handlers) {
    const inStore = yield* storeRunner

    return handlers
      .handle("week", ({ params }) => inStore(weekView(params.weekStart)))
      .handle("putSlots", ({ params, payload }) =>
        inStore(
          Effect.map(recorded(putSlots(params.weekStart, payload)), ({ checkpointId, value }) => ({
            checkpointId,
            slots: value
          }))
        )
      )
      .handle("markSlot", ({ params, payload }) =>
        inStore(
          Effect.map(recorded(markSlot(params.weekStart, params.slotId, payload)), ({ checkpointId, value }) => ({
            checkpointId,
            slot: value
          }))
        )
      )
      .handle("removeSlot", ({ params, query }) =>
        inStore(
          Effect.map(recorded(removeSlot(params.weekStart, params.slotId, query.version)), ({ checkpointId }) => ({
            checkpointId
          }))
        )
      )
      .handle("copy", ({ params, payload }) =>
        inStore(
          Effect.map(recorded(copyWeek(params.weekStart, payload.targetWeekStart)), ({ checkpointId, value }) => ({
            checkpointId,
            ...value
          }))
        )
      )
  })
)

const listOf = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.map(recorded(work), ({ checkpointId, value }) => ({ checkpointId, list: value }))

const spent = Effect.fail(new ProductMatcherUnavailable({ cause: "The Member's model calls are used up" }))

/** What matching gets when the Member may not call the model now: it then suggests nothing. */
const noMatcher = ProductMatcher.of({ searches: () => spent, judge: () => spent })

const ShoppingListHandlers = HttpApiBuilder.group(
  RefoodApi,
  "shoppingLists",
  Effect.fn(function* (handlers) {
    const inStore = yield* storeRunner
    const silpo = yield* SilpoClient
    const matcher = yield* ProductMatcher
    const limiter = yield* TranslationLimiter
    const cartJobs = yield* FiberSet.make()
    /** Matching calls the model, so it takes from the same allowance as translations. */
    const allowedMatcher = Effect.flatMap(Effect.service(CurrentMember), (member) =>
      limiter.take(member.id, webClient).pipe(
        Effect.as(matcher),
        Effect.catchTag("TranslationRateLimited", () => Effect.succeed(noMatcher))
      )
    )

    return handlers
      .handle("generate", ({ payload }) =>
        inStore(Effect.map(recorded(generateList(payload)), ({ checkpointId, value }) => ({ checkpointId, ...value })))
      )
      .handle("current", () => inStore(currentList))
      .handle("addItem", ({ params, payload }) => inStore(listOf(addItem(params.id, payload))))
      .handle("patchItem", ({ params, payload }) => inStore(listOf(patchItem(params.id, params.itemId, payload))))
      .handle("removeItem", ({ params, query }) => inStore(listOf(removeItem(params.id, params.itemId, query.version))))
      .handle("addBought", ({ params, payload }) => inStore(listOf(addBought(params.id, payload))))
      .handle("match", ({ params }) =>
        Effect.flatMap(allowedMatcher, (allowed) =>
          inStore(
            matchList(params.id).pipe(
              Effect.provideService(SilpoClient, silpo),
              Effect.provideService(ProductMatcher, allowed)
            )
          )
        )
      )
      .handle("sync", ({ params, payload }) =>
        inStore(
          // A client that hangs up must not leave the cart changed with nothing recorded to undo.
          FiberSet.run(
            cartJobs,
            Effect.provideService(syncList(params.id, payload.version, payload.lines), SilpoClient, silpo)
          ).pipe(Effect.flatMap(Fiber.join))
        )
      )
  })
)

const viewOf = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.map(recorded(work), ({ checkpointId, value }) => ({ checkpointId, view: value }))

const MealPrepHandlers = HttpApiBuilder.group(
  RefoodApi,
  "mealPreps",
  Effect.fn(function* (handlers) {
    const inStore = yield* storeRunner

    return handlers
      .handle("list", ({ query }) => inStore(listMealPreps(query.status)))
      .handle("get", ({ params }) => inStore(readMealPrep(params.id)))
      .handle("progress", ({ params, payload }) =>
        inStore(recordPrepEvent(params.id, payload.revisionId, payload.event))
      )
      .handle("finish", ({ params, payload }) =>
        inStore(
          Effect.map(recorded(finishDishes(params.id, payload)), ({ checkpointId, value }) => ({
            checkpointId,
            ...value
          }))
        )
      )
      .handle("move", ({ params, payload }) =>
        inStore(viewOf(moveMealPrep(params.id, payload.version, payload.cookOn)))
      )
      .handle("end", ({ params }) => inStore(viewOf(endMealPrep(params.id))))
      .handle("resume", ({ params }) => inStore(viewOf(resumeMealPrep(params.id))))
      .handle("startOver", ({ params }) => inStore(viewOf(startMealPrepOver(params.id))))
      .handle("remove", ({ params, query }) =>
        inStore(
          Effect.map(recorded(deleteMealPrep(params.id, query.version)), ({ checkpointId }) => ({ checkpointId }))
        )
      )
  })
)

const PantryHandlers = HttpApiBuilder.group(
  RefoodApi,
  "pantry",
  Effect.fn(function* (handlers) {
    const inStore = yield* storeRunner
    const teller = yield* PantryTeller

    return handlers
      .handle("items", () => inStore(pantryItems))
      .handle("change", ({ payload }) =>
        inStore(
          Effect.map(recorded(changePantry(payload.changes)), ({ checkpointId, value }) => ({ checkpointId, ...value }))
        )
      )
      .handle("tell", ({ payload }) =>
        Effect.flatMap(Effect.flatMap(Effect.service(CurrentMember), householdScope), (scope) =>
          teller.tell(scope, payload)
        )
      )
  })
)

const KitchenNoteHandlers = HttpApiBuilder.group(
  RefoodApi,
  "kitchenNotes",
  Effect.fn(function* (handlers) {
    const inStore = yield* storeRunner

    return handlers
      .handle("list", () => inStore(kitchenNotes))
      .handle("add", ({ payload }) =>
        inStore(
          Effect.map(recorded(addKitchenNote(payload.text)), ({ checkpointId, value }) => ({
            note: value,
            checkpointId
          }))
        )
      )
      .handle("edit", ({ params, payload }) =>
        inStore(
          Effect.map(
            recorded(editKitchenNote(params.id, payload.version, payload.text)),
            ({ checkpointId, value }) => ({
              note: value,
              checkpointId
            })
          )
        )
      )
      .handle("remove", ({ params, query }) =>
        inStore(
          Effect.map(recorded(removeKitchenNote(params.id, query.version)), ({ checkpointId }) => ({ checkpointId }))
        )
      )
  })
)

const CheckpointHandlers = HttpApiBuilder.group(
  RefoodApi,
  "checkpoints",
  Effect.fn(function* (handlers) {
    const inStore = yield* storeRunner
    const silpo = yield* SilpoClient
    const cartJobs = yield* FiberSet.make()

    return handlers.handle("undo", ({ params }) =>
      inStore(
        FiberSet.run(cartJobs, Effect.provideService(undo(params.id), SilpoClient, silpo)).pipe(
          Effect.flatMap(Fiber.join)
        )
      )
    )
  })
)

export const PlanningHandlers = Layer.mergeAll(
  PlanHandlers,
  ShoppingListHandlers,
  MealPrepHandlers,
  PantryHandlers,
  KitchenNoteHandlers,
  CheckpointHandlers
)
