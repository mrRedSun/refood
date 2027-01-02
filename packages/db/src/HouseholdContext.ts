import {
  type ChatViewer,
  FoodConstraints,
  HouseholdContextSource,
  HouseholdContextUnavailable,
  HouseholdId,
  HouseholdTarget,
  KitchenNote,
  Locale,
  MemberId,
  MemberPrivateData,
  MemberProfile,
  Theme
} from "@refood/domain"
import { Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { readPantry } from "./Pantry.ts"
import { readHolds } from "./Plans.ts"

const ProfileRow = Schema.Struct({
  id: MemberId,
  household_id: HouseholdId,
  display_name: Schema.String,
  locale: Locale,
  theme: Theme,
  food: Schema.Unknown,
  daily_kcal_target: Schema.NullOr(Schema.NumberFromString)
})

const PrivateRow = Schema.Struct({
  member_id: Schema.String,
  body: Schema.NullOr(Schema.Unknown),
  daily_kcal_override: Schema.NullOr(Schema.NumberFromString)
})

const encodeFood = Schema.encodeEffect(FoodConstraints)
const decodeProfile = Schema.decodeUnknownEffect(MemberProfile)
const decodeNotes = Schema.decodeUnknownEffect(Schema.Array(KitchenNote))
const decodeTargets = Schema.decodeUnknownEffect(Schema.Array(HouseholdTarget))
const decodePrivate = Schema.decodeUnknownEffect(MemberPrivateData)

const unavailable = (cause: unknown) => new HouseholdContextUnavailable({ cause })

/**
 * `HouseholdContextSource` over Postgres. Reads the Household's KitchenNotes, targets and current
 * Members, plus the acting viewer's own `member_private` row only — never another Member's.
 */
export const HouseholdContextSourceLive = Layer.effect(
  HouseholdContextSource,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const load = Effect.fn("HouseholdContextSource.load")(function* (viewer: ChatViewer) {
      const [noteRows, targetRows, memberRows, privateRows] = yield* Effect.all([
        sql`
          SELECT id, household_id AS "householdId", text, author_id AS "authorId", version
          FROM kitchen_notes
          WHERE household_id = ${viewer.householdId} AND deleted_at IS NULL
          ORDER BY created_at, id
        `,
        sql<{ target: unknown }>`
          SELECT target FROM household_targets
          WHERE household_id = ${viewer.householdId} AND deleted_at IS NULL
          ORDER BY id
        `,
        sql`
          SELECT id, household_id, display_name, locale, theme, food, daily_kcal_target
          FROM members
          WHERE household_id = ${viewer.householdId} AND left_at IS NULL
          ORDER BY created_at, id
        `,
        sql`
          SELECT p.member_id, p.body, p.daily_kcal_override
          FROM member_private p
          JOIN members m ON m.id = p.member_id
          WHERE p.member_id = ${viewer.memberId}
            AND m.household_id = ${viewer.householdId}
            AND m.left_at IS NULL
        `
      ]).pipe(Effect.mapError(unavailable))

      const notes = yield* decodeNotes(noteRows).pipe(Effect.mapError(unavailable))
      const targets = yield* decodeTargets(targetRows.map((row) => row.target)).pipe(Effect.mapError(unavailable))
      const profiles = yield* Schema.decodeUnknownEffect(Schema.Array(ProfileRow))(memberRows).pipe(
        Effect.mapError(unavailable)
      )
      const members = yield* Effect.forEach(profiles, (profile) =>
        Effect.gen(function* () {
          const food = yield* Schema.decodeUnknownEffect(FoodConstraints)(profile.food)
          return yield* decodeProfile({
            id: profile.id,
            householdId: profile.household_id,
            displayName: profile.display_name,
            locale: profile.locale,
            theme: profile.theme,
            food: yield* encodeFood(food),
            dailyKcalTarget: profile.daily_kcal_target
          })
        })
      ).pipe(Effect.mapError(unavailable))

      const ownRow = yield* Effect.transposeOption(
        Option.map(Option.fromNullishOr(privateRows[0]), Schema.decodeUnknownEffect(PrivateRow))
      ).pipe(Effect.mapError(unavailable))

      const own = yield* Effect.transposeOption(
        Option.map(ownRow, (row) =>
          decodePrivate({
            memberId: row.member_id,
            body: row.body,
            dailyKcalOverride: row.daily_kcal_override
          })
        )
      ).pipe(Effect.mapError(unavailable))

      const pantry = yield* readPantry(viewer.householdId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(unavailable)
      )

      const held = yield* readHolds(viewer.householdId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.mapError(unavailable)
      )

      return { notes, targets, members, own, pantry, held }
    })

    return HouseholdContextSource.of({ load })
  })
)
