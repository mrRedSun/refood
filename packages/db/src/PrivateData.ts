import { BodyProfile, MemberPrivateData } from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { HouseholdScope } from "./Scope.ts"

const Row = Schema.Struct({
  member_id: Schema.String,
  body: Schema.NullOr(Schema.Unknown),
  daily_kcal_override: Schema.NullOr(Schema.NumberFromString)
})

/**
 * A Member's private data: body measurements and a self-set energy target. Every method acts on
 * the calling Member's own row, taken from `HouseholdScope`, so no other Member, in the Household
 * or not, can read or change it. It is never joined into a Household-visible read.
 */
export class PrivateDataRepository extends Context.Service<
  PrivateDataRepository,
  {
    readonly get: Effect.Effect<MemberPrivateData>
    readonly save: (data: {
      readonly body: Option.Option<BodyProfile>
      readonly dailyKcalOverride: Option.Option<number>
    }) => Effect.Effect<MemberPrivateData>
  }
>()("@refood/db/PrivateDataRepository") {}

export const PrivateDataRepositoryLive = Layer.effect(
  PrivateDataRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const encodeBody = Schema.encodeEffect(BodyProfile)

    const decode = (row: Option.Option<typeof Row.Type>) =>
      Schema.decodeUnknownEffect(MemberPrivateData)({
        memberId: scope.memberId,
        body: Option.getOrNull(Option.flatMap(row, (value) => Option.fromNullishOr(value.body))),
        dailyKcalOverride: Option.getOrNull(
          Option.flatMap(row, (value) => Option.fromNullishOr(value.daily_kcal_override))
        )
      })

    const get = Effect.gen(function* () {
      const rows = yield* sql`SELECT * FROM member_private WHERE member_id = ${scope.memberId}`
      const row = yield* Effect.transposeOption(
        Option.map(Option.fromNullishOr(rows[0]), Schema.decodeUnknownEffect(Row))
      )
      return yield* decode(row)
    }).pipe(Effect.orDie, Effect.withSpan("PrivateDataRepository.get"))

    const save = Effect.fn("PrivateDataRepository.save")(
      (data: { readonly body: Option.Option<BodyProfile>; readonly dailyKcalOverride: Option.Option<number> }) =>
        Effect.gen(function* () {
          const body = yield* Effect.transposeOption(Option.map(data.body, encodeBody))
          const bodyJson = Option.match(body, { onNone: () => null, onSome: (value) => JSON.stringify(value) })
          const override = Option.getOrNull(data.dailyKcalOverride)
          yield* sql`
            INSERT INTO member_private (member_id, body, daily_kcal_override)
            VALUES (${scope.memberId}, ${bodyJson}::jsonb, ${override})
            ON CONFLICT (member_id) DO UPDATE SET body = excluded.body, daily_kcal_override = excluded.daily_kcal_override
          `
          return yield* get
        }).pipe(Effect.orDie)
    )

    return PrivateDataRepository.of({ get, save })
  })
)
