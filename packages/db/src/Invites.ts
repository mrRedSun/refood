import {
  type AlreadyInHousehold,
  checkOneTimeToken,
  Household,
  HouseholdId,
  type HouseholdInvite,
  InviteId,
  InviteNotFound,
  type InvitePreview,
  inviteStatus,
  InviteUnusable,
  MemberId
} from "@refood/domain"
import { Context, DateTime, Effect, Layer, Option, Result, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { lockMemberWithoutHousehold } from "./MemberLock.ts"
import { HouseholdScope } from "./Scope.ts"

const InviteRow = Schema.Struct({
  id: InviteId,
  household_id: HouseholdId,
  invited_by: MemberId,
  created_at: Schema.DateTimeUtcFromDate,
  expires_at: Schema.DateTimeUtcFromDate,
  used_at: Schema.NullOr(Schema.DateTimeUtcFromDate),
  revoked_at: Schema.NullOr(Schema.DateTimeUtcFromDate)
})

const PreviewRow = Schema.Struct({
  ...InviteRow.fields,
  household_name: Schema.String,
  household_version: Schema.Int,
  inviter_name: Schema.String
})

const decodeInvites = Schema.decodeUnknownEffect(Schema.Array(InviteRow))
const decodePreviews = Schema.decodeUnknownEffect(Schema.Array(PreviewRow))

const stateOf = (row: typeof InviteRow.Type) => ({
  expiresAt: row.expires_at,
  usedAt: Option.fromNullOr(row.used_at),
  revokedAt: Option.fromNullOr(row.revoked_at)
})

const toInvite = (row: typeof InviteRow.Type, now: DateTime.Utc): HouseholdInvite => ({
  id: row.id,
  householdId: row.household_id,
  invitedBy: row.invited_by,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  status: inviteStatus(stateOf(row), now)
})

const previewColumns = (sql: SqlClient.SqlClient) => sql`
  i.id, i.household_id, i.invited_by, i.created_at, i.expires_at, i.used_at, i.revoked_at,
  h.name AS household_name, h.version AS household_version, m.display_name AS inviter_name
`

/**
 * Household invites. The database keeps only the SHA-256 of each invite token. Creating, listing
 * and revoking act on the caller's Household from `HouseholdScope`; previewing and accepting are
 * done by the invitee, who is not in it yet, and hold the token instead.
 */
export class InviteRepository extends Context.Service<
  InviteRepository,
  {
    readonly create: (invite: {
      readonly tokenHash: string
      readonly expiresAt: DateTime.Utc
    }) => Effect.Effect<HouseholdInvite, never, HouseholdScope>
    /** The Household's invites, newest first. */
    readonly list: Effect.Effect<readonly HouseholdInvite[], never, HouseholdScope>
    /** Revokes an open invite. Revoking one that is already used, revoked or expired changes nothing. */
    readonly revoke: (id: InviteId) => Effect.Effect<void, InviteNotFound, HouseholdScope>
    /** What the confirm page shows, whether or not the invite can still be used. */
    readonly preview: (tokenHash: string) => Effect.Effect<Option.Option<InvitePreview>>
    /**
     * Joins the Member to the invite's Household and marks the invite used by them, in one
     * transaction, so two acceptances of one invite cannot both succeed.
     */
    readonly accept: (
      tokenHash: string,
      memberId: MemberId
    ) => Effect.Effect<HouseholdId, InviteNotFound | InviteUnusable | AlreadyInHousehold>
  }
>()("@refood/db/InviteRepository") {}

export const InviteRepositoryLive = Layer.effect(
  InviteRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    // Database failures and rows the domain could not have written are not something a caller can
    // act on, so they become defects, reported by the app's edge.
    const defects = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
        Effect.provideService(SqlClient.SqlClient, sql)
      )

    const create = Effect.fn("InviteRepository.create")(
      (invite: { readonly tokenHash: string; readonly expiresAt: DateTime.Utc }) =>
        Effect.gen(function* () {
          const scope = yield* HouseholdScope
          const now = yield* DateTime.now
          const rows = yield* decodeInvites(
            yield* sql`
              INSERT INTO household_invites (token_hash, household_id, invited_by, created_at, expires_at)
              VALUES (${invite.tokenHash}, ${scope.householdId}, ${scope.memberId}, ${DateTime.toDateUtc(now)},
                ${DateTime.toDateUtc(invite.expiresAt)})
              RETURNING id, household_id, invited_by, created_at, expires_at, used_at, revoked_at
            `
          )
          const row = yield* Effect.fromOption(Option.fromNullishOr(rows[0])).pipe(Effect.orDie)
          return toInvite(row, now)
        }).pipe(defects)
    )

    const list = Effect.gen(function* () {
      const scope = yield* HouseholdScope
      const now = yield* DateTime.now
      const rows = yield* decodeInvites(
        yield* sql`
          SELECT id, household_id, invited_by, created_at, expires_at, used_at, revoked_at
          FROM household_invites WHERE household_id = ${scope.householdId}
          ORDER BY created_at DESC, id
        `
      )
      return rows.map((row) => toInvite(row, now))
    }).pipe(defects, Effect.withSpan("InviteRepository.list"))

    const revoke = Effect.fn("InviteRepository.revoke")((id: InviteId) =>
      Effect.gen(function* () {
        const scope = yield* HouseholdScope
        const now = yield* DateTime.now
        const rows = yield* sql<{ id: string }>`
          SELECT id FROM household_invites WHERE id = ${id} AND household_id = ${scope.householdId}
        `
        if (rows.length === 0) {
          yield* Effect.fail(new InviteNotFound())
        }
        yield* sql`
          UPDATE household_invites SET revoked_at = ${DateTime.toDateUtc(now)}
          WHERE id = ${id} AND household_id = ${scope.householdId} AND used_at IS NULL AND revoked_at IS NULL
        `
      }).pipe(defects)
    )

    const preview = Effect.fn("InviteRepository.preview")((tokenHash: string) =>
      Effect.gen(function* () {
        const rows = yield* decodePreviews(
          yield* sql`
            SELECT ${previewColumns(sql)}
            FROM household_invites i
            JOIN households h ON h.id = i.household_id AND h.deleted_at IS NULL
            JOIN members m ON m.id = i.invited_by
            WHERE i.token_hash = ${tokenHash}
          `
        )
        return yield* Effect.transposeOption(
          Option.map(Option.fromNullishOr(rows[0]), (row) =>
            Schema.decodeUnknownEffect(Household)({
              id: row.household_id,
              name: row.household_name,
              version: row.household_version
            }).pipe(
              Effect.map((household): InvitePreview => ({
                household,
                inviterName: row.inviter_name,
                state: stateOf(row)
              }))
            )
          )
        )
      }).pipe(defects)
    )

    const accept = Effect.fn("InviteRepository.accept")((tokenHash: string, memberId: MemberId) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const now = yield* DateTime.now
            const invites = yield* decodeInvites(
              yield* sql`
                SELECT i.id, i.household_id, i.invited_by, i.created_at, i.expires_at, i.used_at, i.revoked_at
                FROM household_invites i
                JOIN households h ON h.id = i.household_id AND h.deleted_at IS NULL
                WHERE i.token_hash = ${tokenHash}
                FOR UPDATE OF i
              `
            )
            const invite = yield* Effect.fromOption(Option.fromNullishOr(invites[0])).pipe(
              Effect.mapError(() => new InviteNotFound())
            )
            const usable = checkOneTimeToken(stateOf(invite), now)
            if (Result.isFailure(usable)) {
              yield* Effect.fail(new InviteUnusable({ reason: usable.failure }))
            }
            yield* lockMemberWithoutHousehold(memberId)
            const at = DateTime.toDateUtc(now)
            yield* sql`UPDATE household_invites SET used_at = ${at}, used_by = ${memberId} WHERE id = ${invite.id}`
            yield* sql`UPDATE members SET household_id = ${invite.household_id} WHERE id = ${memberId}`
            return invite.household_id
          })
        )
        .pipe(defects)
    )

    return InviteRepository.of({ create, list, revoke, preview, accept })
  })
)
