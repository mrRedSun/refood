import {
  askAgain,
  type EstimatedFood,
  FoodFigures,
  FoodKey,
  foodSubject,
  KnownFoods,
  referenceFoods,
  withEstimates
} from "@refood/domain"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { type UsedBy, type UsedRecipe, usedRecipes } from "./FoodUses.ts"

/** The model's estimates, which belong to no Household, and the count of what was asked each day. */
export class FoodEstimateStore extends Context.Service<
  FoodEstimateStore,
  {
    /** The estimates kept for any of these keys. */
    readonly answered: (keys: readonly FoodKey[]) => Effect.Effect<readonly EstimatedFood[]>
    /** The Recipes and cards of every Household, for the background job, which belongs to none. */
    readonly everyUse: Effect.Effect<readonly UsedRecipe[]>
    /** The estimates of the foods in the Recipes and cards one Member of a Household can see. */
    readonly visibleTo: (viewer: UsedBy) => Effect.Effect<readonly EstimatedFood[]>
    /** Those of these keys that are not to be asked now: answered, or waiting their turn. */
    readonly settled: (keys: readonly FoodKey[], now: DateTime.Utc) => Effect.Effect<ReadonlySet<FoodKey>>
    readonly keep: (estimates: readonly EstimatedFood[]) => Effect.Effect<void>
    /** Counts an answer that was refused or left out, and sets when to ask again. */
    readonly refuse: (
      foods: readonly { readonly key: FoodKey; readonly name: string }[],
      now: DateTime.Utc
    ) => Effect.Effect<void>
    /**
     * How many of `wanted` foods may be asked on this day with `perDay` at most, and counts them as
     * asked, before they are, so that a loop cannot spend the allowance.
     */
    readonly allow: (wanted: number, perDay: number, now: DateTime.Utc) => Effect.Effect<number>
    /** Marks these keys used now, and forgets what nothing used since `unusedSince`. */
    readonly used: (keys: readonly FoodKey[], now: DateTime.Utc, unusedSince: DateTime.Utc) => Effect.Effect<void>
  }
>()("@refood/db/FoodEstimateStore") {}

const Answered = Schema.Struct({ key: FoodKey, name: Schema.NonEmptyString, figures: Schema.Unknown })
const decodeFigures = Schema.decodeUnknownOption(FoodFigures)

export const FoodEstimateStoreLive = Layer.effect(
  FoodEstimateStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const answered = Effect.fn("FoodEstimateStore.answered")(function* (keys: readonly FoodKey[]) {
      if (keys.length === 0) {
        return []
      }
      const rows = yield* sql`
        SELECT key, name, figures FROM food_estimates WHERE figures IS NOT NULL AND ${sql.in("key", keys)}
        ORDER BY key
      `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Answered))))
      // Figures a later release wrote in a shape this one cannot read count as not there.
      return rows.flatMap(({ key, name, figures }) =>
        Option.toArray(Option.map(decodeFigures(figures), (read): EstimatedFood => ({ key, name, figures: read })))
      )
    }, Effect.orDie)

    const settled = Effect.fn("FoodEstimateStore.settled")(function* (keys: readonly FoodKey[], now: DateTime.Utc) {
      if (keys.length === 0) {
        return new Set<FoodKey>()
      }
      const rows = yield* sql<{ key: string }>`
        SELECT key FROM food_estimates
        WHERE ${sql.in("key", keys)}
          AND (figures IS NOT NULL OR next_try_at > ${DateTime.toDateUtc(now)})
      `
      return new Set(rows.map((row) => FoodKey.make(row.key)))
    }, Effect.orDie)

    const keep = Effect.fn("FoodEstimateStore.keep")(
      (estimates: readonly EstimatedFood[]) =>
        Effect.forEach(
          estimates,
          ({ key, name, figures }) => sql`
            INSERT INTO food_estimates (key, name, figures) VALUES (${key}, ${name}, ${JSON.stringify(figures)}::jsonb)
            ON CONFLICT (key) DO UPDATE SET figures = EXCLUDED.figures, next_try_at = NULL
          `,
          { discard: true }
        ),
      Effect.orDie
    )

    const refuse = Effect.fn("FoodEstimateStore.refuse")(
      (foods: readonly { readonly key: FoodKey; readonly name: string }[], now: DateTime.Utc) =>
        sql.withTransaction(
          Effect.forEach(
            foods,
            Effect.fnUntraced(function* ({ key, name }) {
              const rows = yield* sql<{ refused: number }>`
                INSERT INTO food_estimates (key, name, refused) VALUES (${key}, ${name}, 1)
                ON CONFLICT (key) DO UPDATE SET refused = food_estimates.refused + 1
                RETURNING refused
              `
              const due = DateTime.toDateUtc(askAgain(rows[0]?.refused ?? 1, now))
              yield* sql`
                UPDATE food_estimates SET next_try_at = ${due}
                WHERE key = ${key} AND figures IS NULL
              `
            }),
            { discard: true }
          )
        ),
      Effect.orDie
    )

    const allow = Effect.fn("FoodEstimateStore.allow")(function* (wanted: number, perDay: number, now: DateTime.Utc) {
      const day = DateTime.formatIsoDateUtc(now)
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO food_estimate_asks (day, asked) VALUES (${day}, 0) ON CONFLICT (day) DO NOTHING`
          const rows = yield* sql<{ asked: number }>`SELECT asked FROM food_estimate_asks WHERE day = ${day} FOR UPDATE`
          const granted = Math.max(0, Math.min(wanted, perDay - (rows[0]?.asked ?? 0)))
          yield* sql`UPDATE food_estimate_asks SET asked = asked + ${granted} WHERE day = ${day}`
          return granted
        })
      )
    }, Effect.orDie)

    const used = Effect.fn("FoodEstimateStore.used")(function* (
      keys: readonly FoodKey[],
      now: DateTime.Utc,
      unusedSince: DateTime.Utc
    ) {
      if (keys.length > 0) {
        yield* sql`UPDATE food_estimates SET used_at = ${DateTime.toDateUtc(now)} WHERE ${sql.in("key", keys)}`
      }
      yield* sql`DELETE FROM food_estimates WHERE used_at < ${DateTime.toDateUtc(unusedSince)}`
    }, Effect.orDie)

    const everyUse = usedRecipes(Option.none()).pipe(Effect.provideService(SqlClient.SqlClient, sql))

    const visibleTo = Effect.fn("FoodEstimateStore.visibleTo")(function* (viewer: UsedBy) {
      const recipes = yield* usedRecipes(Option.some(viewer)).pipe(Effect.provideService(SqlClient.SqlClient, sql))
      const lines = recipes.flatMap(({ ingredients }) => ingredients)
      return yield* answered([...new Set(lines.map((line) => foodSubject(line, referenceFoods).key))])
    })

    return FoodEstimateStore.of({ everyUse, visibleTo, answered, settled, keep, refuse, allow, used })
  })
)

/** `KnownFoods` over the reference list and the stored estimates. */
export const KnownFoodsLive = Layer.effect(
  KnownFoods,
  Effect.gen(function* () {
    const store = yield* FoodEstimateStore
    return KnownFoods.of({
      forLines: (lines) =>
        Effect.map(
          store.answered([...new Set(lines.map((line) => foodSubject(line, referenceFoods).key))]),
          (estimates) => withEstimates(referenceFoods, estimates)
        )
    })
  })
).pipe(Layer.provideMerge(FoodEstimateStoreLive))
