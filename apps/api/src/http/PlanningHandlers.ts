import { CurrentMember, RefoodApi } from "@refood/domain"
import {
  addItem,
  copyWeek,
  currentList,
  generateList,
  matchList,
  patchItem,
  PlanningAccess,
  PlanningStore,
  putSlots,
  recorded,
  removeItem,
  removeSlot,
  syncList,
  undo,
  weekView
} from "@refood/mcp-server"
import { SilpoClient } from "@refood/silpo"
import { Effect, Fiber, FiberSet, Layer } from "effect"
import { HttpApiBuilder } from "effect/http-api"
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

const ShoppingListHandlers = HttpApiBuilder.group(
  RefoodApi,
  "shoppingLists",
  Effect.fn(function* (handlers) {
    const inStore = yield* storeRunner
    const silpo = yield* SilpoClient
    const cartJobs = yield* FiberSet.make()

    return handlers
      .handle("generate", ({ payload }) =>
        inStore(Effect.map(recorded(generateList(payload)), ({ checkpointId, value }) => ({ checkpointId, ...value })))
      )
      .handle("current", () => inStore(currentList))
      .handle("addItem", ({ params, payload }) => inStore(listOf(addItem(params.id, payload))))
      .handle("patchItem", ({ params, payload }) => inStore(listOf(patchItem(params.id, params.itemId, payload))))
      .handle("removeItem", ({ params, query }) => inStore(listOf(removeItem(params.id, params.itemId, query.version))))
      .handle("match", ({ params }) => inStore(Effect.provideService(matchList(params.id), SilpoClient, silpo)))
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

export const PlanningHandlers = Layer.mergeAll(PlanHandlers, ShoppingListHandlers, CheckpointHandlers)
