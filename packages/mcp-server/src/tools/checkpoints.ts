import { CheckpointSummary } from "@refood/db"
import { AgentCheckpointId, type AggregateKind, type McpScope } from "@refood/domain"
import { SilpoClient } from "@refood/silpo"
import { Effect, Option, Schema } from "effect"
import { defineTool, encoded, trusted } from "../Tool.ts"

const scopeToUndo: Readonly<Record<AggregateKind, McpScope>> = {
  Recipe: "recipes:write",
  WeeklyPlan: "plan:write",
  MealSlot: "plan:write",
  ShoppingList: "plan:write",
  KitchenNote: "kitchen-notes:write",
  Household: "kitchen-notes:write",
  PantryItem: "plan:write",
  MealPrep: "plan:write"
}

export const checkpointTools = Effect.gen(function* () {
  const silpo = yield* SilpoClient

  return [
    defineTool({
      name: "list_checkpoints",
      description: "Recent sets of changes, newest first, each of which may be undone as a whole.",
      input: Schema.Struct({
        limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })))
      }),
      scopes: ["household:read"],
      readOnly: true,
      run: ({ limit }, { repositories }) =>
        repositories.checkpoints.recent(limit ?? 10).pipe(
          Effect.flatMap((found) => encoded(Schema.Array(CheckpointSummary), found)),
          Effect.map(trusted)
        )
    }),
    defineTool({
      name: "revert_checkpoint",
      description: "Undoes everything one checkpoint changed, the Silpo cart included.",
      input: Schema.Struct({ checkpointId: AgentCheckpointId }),
      scopes: [],
      readOnly: false,
      risk: "destructive",
      run: ({ checkpointId }, { memberId, householdId, repositories, authorize }) =>
        Effect.gen(function* () {
          const summary = yield* repositories.checkpoints.summary(checkpointId)
          const scopes = new Set(summary.changes.map((change) => scopeToUndo[change.kind]))
          if (summary.changesCart) {
            scopes.add("silpo:cart")
          }
          // Checked before anything is undone: a token without silpo:cart must not move the cart.
          yield* authorize([...scopes], "destructive")
          const { cart } = yield* repositories.checkpoints.undo(checkpointId)
          if (Option.isNone(cart)) {
            return trusted({ undone: checkpointId })
          }
          // The database part is committed, so a cart that cannot be reached is reported, not failed.
          const restored = yield* silpo
            .withSession(
              { memberId, householdId },
              (session) => session.undoCartChanges(cart.value.diff),
              cart.value.connectionId
            )
            .pipe(
              Effect.map((result) => ({ restored: true, notRestored: result.notRestored })),
              Effect.catch((error) =>
                Effect.logWarning("cart undo failed").pipe(
                  Effect.annotateLogs({ errorTag: error._tag }),
                  Effect.as({ restored: false, notRestored: cart.value.diff.map((change) => change.productId) })
                )
              )
            )
          return trusted({ undone: checkpointId, cart: restored })
        })
    })
  ]
})
