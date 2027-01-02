import {
  AgentCheckpointId,
  type ChatCardId,
  ChatThreadId,
  type ChatViewer,
  draftPlan,
  plannedEntries,
  type RecipeId,
  suggestedCards,
  ToolCard,
  WeekDraftApplied,
  type WeekDraftApplyRequest,
  WeekDraftNotFound,
  WeekDraftStale,
  WeekDraftSuperseded
} from "@refood/domain"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { makeCheckpointRepository } from "./Checkpoints.ts"
import { makePlanRepository } from "./Plans.ts"
import { ChangeContext, HouseholdScope } from "./Scope.ts"
import { SuggestionStore } from "./Suggestions.ts"

/** Taking over a week the chef put together, from its card, when the Member taps it. */
export class WeekDraftStore extends Context.Service<
  WeekDraftStore,
  {
    /**
     * Saves the draft's suggestions, then fills the week as `draftPlan` decides, as one
     * AgentCheckpoint and one transaction, and marks the card applied. Nothing is written when a
     * Recipe, suggestion or Member it names is gone. A card already applied answers with what was
     * written then and changes nothing, unless that was undone. Only the thread's owner applies, and
     * only the latest draft of a thread.
     */
    readonly apply: (
      viewer: ChatViewer,
      cardId: ChatCardId,
      request: WeekDraftApplyRequest
    ) => Effect.Effect<WeekDraftApplied, WeekDraftNotFound | WeekDraftSuperseded | WeekDraftStale>
  }
>()("@refood/db/WeekDraftStore") {}

const Row = Schema.Struct({
  thread_id: ChatThreadId,
  card: ToolCard.cases.WeekDraft,
  applied_checkpoint_id: Schema.NullOr(AgentCheckpointId),
  /** Whether that checkpoint's changes still stand. */
  stands: Schema.Boolean,
  superseded: Schema.Boolean,
  members: Schema.Int
})

const encodeApplied = Schema.encodeEffect(WeekDraftApplied)

export const WeekDraftStoreLive = Layer.effect(
  WeekDraftStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const suggestions = yield* SuggestionStore

    const apply = Effect.fn("WeekDraftStore.apply")(function* (
      viewer: ChatViewer,
      cardId: ChatCardId,
      request: WeekDraftApplyRequest
    ) {
      const scope = { memberId: viewer.memberId, householdId: viewer.householdId }
      const scoped = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient | HouseholdScope>) =>
        effect.pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.provideService(HouseholdScope, scope))
      const plans = yield* scoped(makePlanRepository)
      const checkpoints = yield* scoped(makeCheckpointRepository)

      // The card is locked first, so of two taps at once one finds it applied.
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql`
              SELECT c.thread_id, c.card, c.applied_checkpoint_id,
                coalesce(k.state <> 'Undone', FALSE) AS stands,
                EXISTS (
                  SELECT 1 FROM chat_cards n
                  WHERE n.thread_id = c.thread_id AND n.position > c.position AND n.card->>'_tag' = 'WeekDraft'
                ) AS superseded,
                (SELECT count(*)::int FROM members m WHERE m.household_id = t.household_id AND m.left_at IS NULL) AS members
              FROM chat_cards c JOIN chat_threads t ON t.id = c.thread_id
              LEFT JOIN agent_checkpoints k ON k.id = c.applied_checkpoint_id
              WHERE c.id = ${cardId}
                AND c.card->>'_tag' = 'WeekDraft'
                AND t.member_id = ${viewer.memberId}
                AND t.household_id = ${viewer.householdId}
                AND t.deleted_at IS NULL
              FOR UPDATE OF c
            `
            const found = yield* Effect.fromOption(Option.fromNullishOr(rows[0]), () => new WeekDraftNotFound())
            const row = yield* Effect.orDie(Schema.decodeUnknownEffect(Row)(found))
            if (row.stands && Option.isSome(row.card.applied)) return row.card.applied.value
            if (row.superseded) yield* new WeekDraftSuperseded()

            const { draft } = row.card
            const checkpointId = yield* checkpoints.open
            const within = {
              thread: Option.some(row.thread_id),
              checkpoint: Option.some(checkpointId),
              origin: "member"
            } as const
            // The suggestions first, each once, so a dish of theirs is planned with its Recipe.
            const saved = new Map<ChatCardId, RecipeId>()
            let created = 0
            for (const suggestion of suggestedCards(plannedEntries(draft, request.leftOut))) {
              const answer = yield* suggestions
                .save(viewer, suggestion, within)
                .pipe(Effect.catchTag("SuggestionNotFound", () => Effect.fail(new WeekDraftStale())))
              saved.set(suggestion, answer.recipe.id)
              // One saved before answers with its own checkpoint.
              if (Option.contains(answer.checkpointId, checkpointId)) created += 1
            }

            const change = <A, E>(effect: Effect.Effect<A, E, ChangeContext>) =>
              effect.pipe(
                Effect.provideService(ChangeContext, { checkpoint: Option.some(checkpointId), origin: "member" })
              )
            const week = yield* plans.forWeek(draft.weekStart)
            const plan = Option.isSome(week)
              ? week.value.plan
              : yield* change(plans.create(draft.weekStart)).pipe(Effect.catchTag("AlreadyExists", Effect.die))
            const slots = Option.isSome(week) ? week.value.slots : []
            const decided = draftPlan(draft, slots, request, row.members)
            yield* Effect.forEach(
              decided.remove,
              (slot) =>
                change(plans.removeSlot(slot.id, slot.version)).pipe(
                  // The week was read under this transaction, so the slot is as it was read.
                  Effect.catchTags({ NotFound: Effect.die, RevisionConflict: Effect.die })
                ),
              { concurrency: 1, discard: true }
            )
            yield* Effect.forEach(
              decided.add,
              (entry) => {
                const recipeId =
                  entry.dish._tag === "Saved"
                    ? Option.some(entry.dish.recipeId)
                    : entry.dish._tag === "Suggested"
                      ? Option.fromUndefinedOr(saved.get(entry.dish.cardId))
                      : Option.none<RecipeId>()
                return change(
                  plans.addSlot(plan.id, {
                    day: entry.day,
                    meal: entry.meal,
                    recipeId,
                    servings: entry.servings,
                    eatenBy: entry.eatenBy
                  })
                ).pipe(
                  // A Recipe deleted since, or a Member who left, is named by the draft only.
                  Effect.catchTag("NotFound", () => Effect.fail(new WeekDraftStale()))
                )
              },
              { concurrency: 1, discard: true }
            )
            yield* Effect.orDie(checkpoints.close(checkpointId, Option.none()))
            const applied: WeekDraftApplied = {
              at: yield* DateTime.now,
              checkpointId,
              saved: created,
              planned: decided.add.length
            }
            const encoded = JSON.stringify(yield* Effect.orDie(encodeApplied(applied)))
            yield* sql`
              UPDATE chat_cards
              SET card = jsonb_set(card, '{applied}', ${encoded}::jsonb), applied_checkpoint_id = ${checkpointId}
              WHERE id = ${cardId}
            `
            return applied
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die))
    })

    return WeekDraftStore.of({ apply })
  })
)
