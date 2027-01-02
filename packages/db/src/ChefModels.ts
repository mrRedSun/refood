import { ChefModelChoice, ChefModelForbidden, ChefModelSource, ChefModelUnavailable } from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { HouseholdScope } from "./Scope.ts"

/**
 * The instance's one choice of chef model. It belongs to no Household, so who may touch it is
 * decided here: only a Member of the first Household, the people who run the server. A deleted
 * first Household still counts, so the right never passes to another.
 */
export class ChefModelRepository extends Context.Service<
  ChefModelRepository,
  {
    readonly chosen: Effect.Effect<Option.Option<ChefModelChoice>, ChefModelForbidden, HouseholdScope>
    /** None returns to what the server's environment says. */
    readonly choose: (choice: Option.Option<ChefModelChoice>) => Effect.Effect<void, ChefModelForbidden, HouseholdScope>
  }
>()("@refood/db/ChefModelRepository") {}

const stored = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql`SELECT model, effort FROM chef_model`
  const found = yield* Schema.decodeUnknownEffect(Schema.Array(ChefModelChoice))(rows)
  return Option.fromNullishOr(found[0])
})

export const ChefModelRepositoryLive = Layer.effect(
  ChefModelRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const runsTheServer = Effect.gen(function* () {
      const scope = yield* HouseholdScope
      const rows = yield* sql`
        SELECT 1 FROM members
        WHERE id = ${scope.memberId} AND household_id = ${scope.householdId} AND left_at IS NULL
          AND household_id = (SELECT id FROM households ORDER BY created_at, id LIMIT 1)
      `
      if (rows.length === 0) {
        yield* Effect.fail(new ChefModelForbidden())
      }
    })

    const chosen = runsTheServer.pipe(
      Effect.andThen(Effect.provideService(stored, SqlClient.SqlClient, sql)),
      Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
      Effect.withSpan("ChefModelRepository.chosen")
    )

    const choose = Effect.fn("ChefModelRepository.choose")(
      function* (choice: Option.Option<ChefModelChoice>) {
        yield* runsTheServer
        yield* Option.match(choice, {
          onNone: () => sql`DELETE FROM chef_model`,
          onSome: ({ effort, model }) => sql`
          INSERT INTO chef_model (model, effort) VALUES (${model}, ${effort})
          ON CONFLICT (singleton) DO UPDATE SET model = excluded.model, effort = excluded.effort
        `
        })
      },
      Effect.catchTag("SqlError", Effect.die)
    )

    return { chosen, choose }
  })
)

/** The choice as the chef reads it before a turn, whoever the turn is for. */
export const ChefModelSourceLive = Layer.effect(
  ChefModelSource,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return {
      chosen: stored.pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError((cause) => new ChefModelUnavailable({ cause })),
        Effect.withSpan("ChefModelSource.chosen")
      )
    }
  })
)
