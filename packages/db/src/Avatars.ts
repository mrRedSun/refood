import { AvatarId, MemberId, MemberPicture } from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"

const Row = Schema.Struct({ member_id: MemberId, avatar_id: AvatarId })

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row))

const toPicture = (row: typeof Row.Type): MemberPicture => ({ memberId: row.member_id, avatarId: row.avatar_id })

/**
 * Which picture each Member has. Writes act on the Member named by the caller's identity. A Member
 * reads their own picture and those of the Members who are in their Household now; anyone who left
 * it, or was never in it, reads as having none.
 */
export class AvatarRepository extends Context.Service<
  AvatarRepository,
  {
    /** The pictures `viewer` may see. */
    readonly visibleTo: (viewer: MemberId) => Effect.Effect<readonly MemberPicture[]>
    /** Whose picture this is, when `viewer` may see it. */
    readonly ownerFor: (viewer: MemberId, avatarId: AvatarId) => Effect.Effect<Option.Option<MemberId>>
    /** Makes `avatarId` the Member's picture, and returns the one it replaced. */
    readonly replace: (memberId: MemberId, avatarId: AvatarId) => Effect.Effect<Option.Option<AvatarId>>
    /** Takes the Member's picture away, and returns it. */
    readonly remove: (memberId: MemberId) => Effect.Effect<Option.Option<AvatarId>>
    /** Every picture some Member has, for finding files that belong to nobody. */
    readonly all: Effect.Effect<ReadonlySet<AvatarId>>
  }
>()("@refood/db/AvatarRepository") {}

export const AvatarRepositoryLive = Layer.effect(
  AvatarRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const visible = (viewer: MemberId) => sql`
      FROM members viewer
      JOIN members owner ON owner.id = viewer.id
        OR (viewer.left_at IS NULL AND owner.left_at IS NULL AND owner.household_id = viewer.household_id)
      JOIN member_avatars picture ON picture.member_id = owner.id
      WHERE viewer.id = ${viewer}
    `
    const previous = (rows: ReadonlyArray<unknown>) =>
      Effect.map(decodeRows(rows), (found) => Option.map(Option.fromNullishOr(found[0]), (row) => row.avatar_id))

    const visibleTo = Effect.fn("AvatarRepository.visibleTo")(function* (viewer: MemberId) {
      const rows = yield* sql`SELECT picture.member_id, picture.avatar_id ${visible(viewer)}`
      return (yield* decodeRows(rows)).map(toPicture)
    }, Effect.orDie)

    const ownerFor = Effect.fn("AvatarRepository.ownerFor")(function* (viewer: MemberId, avatarId: AvatarId) {
      const rows = yield* sql`
        SELECT picture.member_id, picture.avatar_id ${visible(viewer)} AND picture.avatar_id = ${avatarId}
      `
      return Option.map(Option.fromNullishOr((yield* decodeRows(rows))[0]), (row) => row.member_id)
    }, Effect.orDie)

    // The Member's row is locked first, so two uploads at once each learn of the file they replace.
    const lock = (memberId: MemberId) => sql`SELECT id FROM members WHERE id = ${memberId} FOR UPDATE`

    const replace = Effect.fn("AvatarRepository.replace")(function* (memberId: MemberId, avatarId: AvatarId) {
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* lock(memberId)
          const before = yield* previous(
            yield* sql`SELECT member_id, avatar_id FROM member_avatars WHERE member_id = ${memberId}`
          )
          yield* sql`
            INSERT INTO member_avatars (member_id, avatar_id) VALUES (${memberId}, ${avatarId})
            ON CONFLICT (member_id) DO UPDATE SET avatar_id = excluded.avatar_id, created_at = now()
          `
          return before
        })
      )
    }, Effect.orDie)

    const remove = Effect.fn("AvatarRepository.remove")(function* (memberId: MemberId) {
      return yield* previous(
        yield* sql`DELETE FROM member_avatars WHERE member_id = ${memberId} RETURNING member_id, avatar_id`
      )
    }, Effect.orDie)

    const all = Effect.gen(function* () {
      const rows = yield* decodeRows(yield* sql`SELECT member_id, avatar_id FROM member_avatars`)
      return new Set(rows.map((row) => row.avatar_id))
    }).pipe(Effect.orDie, Effect.withSpan("AvatarRepository.all"))

    return AvatarRepository.of({ visibleTo, ownerFor, replace, remove, all })
  })
)
