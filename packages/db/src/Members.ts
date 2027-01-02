import {
  HouseholdId,
  Locale,
  MemberId,
  ReleaseNoteId,
  SignedInMember,
  type Since,
  type WhatsNewChange,
  type WhatsNewSettings
} from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"

/** Who signed in, as the identity provider vouched for them. */
export interface SignInIdentity {
  /** The provider's stable `sub` for this person. */
  readonly subject: string
  readonly displayName: string
  readonly locale: Locale
}

export const MemberRow = Schema.Struct({
  id: MemberId,
  display_name: Schema.NonEmptyString,
  locale: Locale,
  household_id: Schema.NullOr(HouseholdId)
})

export const toSignedInMember = (row: typeof MemberRow.Type): SignedInMember => ({
  id: row.id,
  displayName: row.display_name,
  locale: row.locale,
  householdId: Option.fromNullOr(row.household_id)
})

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(MemberRow))

const WhatsNewRow = Schema.Struct({
  whats_new_seen: Schema.NullOr(ReleaseNoteId),
  tell_whats_new: Schema.Boolean,
  predates_whats_new: Schema.Boolean
})

const decodeWhatsNew = Schema.decodeUnknownEffect(WhatsNewRow)

const sinceOf = (row: typeof WhatsNewRow.Type): Since => {
  if (row.whats_new_seen !== null) return { _tag: "Seen", id: row.whats_new_seen }
  return row.predates_whats_new ? { _tag: "EarlierMember" } : { _tag: "NewMember" }
}

/**
 * Members as accounts: found by the identity provider's subject at sign-in, created on the first
 * one. A new Member has no Household yet. Household-visible reads of Members live in
 * `HouseholdRepository`, which never returns body data.
 */
export class MemberRepository extends Context.Service<
  MemberRepository,
  {
    /** The Member for this identity, created on their first sign-in. A later sign-in changes nothing. */
    readonly signIn: (identity: SignInIdentity) => Effect.Effect<SignedInMember>
    readonly find: (id: MemberId) => Effect.Effect<Option.Option<SignedInMember>>
    /** The Member's mark in the list of what changed. `id` is the signed-in Member's own. */
    readonly whatsNew: (id: MemberId) => Effect.Effect<WhatsNewSettings>
    readonly changeWhatsNew: (id: MemberId, change: WhatsNewChange) => Effect.Effect<void>
  }
>()("@refood/db/MemberRepository") {}

export const MemberRepositoryLive = Layer.effect(
  MemberRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const signIn = Effect.fn("MemberRepository.signIn")((identity: SignInIdentity) =>
      Effect.gen(function* () {
        yield* sql`
          INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
          VALUES (gen_random_uuid(), NULL, ${identity.subject}, ${identity.displayName}, ${identity.locale})
          ON CONFLICT (oidc_subject) DO NOTHING
        `
        const rows = yield* decodeRows(
          yield* sql`SELECT id, display_name, locale, household_id FROM members WHERE oidc_subject = ${identity.subject}`
        )
        const row = yield* Effect.fromOption(Option.fromNullishOr(rows[0]))
        return toSignedInMember(row)
      }).pipe(Effect.orDie)
    )

    const find = Effect.fn("MemberRepository.find")((id: MemberId) =>
      Effect.gen(function* () {
        const rows = yield* decodeRows(
          // A Member who left is no one's way in, whatever credential still names them.
          yield* sql`SELECT id, display_name, locale, household_id FROM members WHERE id = ${id} AND left_at IS NULL`
        )
        return Option.map(Option.fromNullishOr(rows[0]), toSignedInMember)
      }).pipe(Effect.orDie)
    )

    const whatsNew = Effect.fn("MemberRepository.whatsNew")(function* (id: MemberId) {
      const rows = yield* sql`
        SELECT whats_new_seen, tell_whats_new, predates_whats_new FROM members WHERE id = ${id}
      `
      // A session names a Member who exists.
      const row = yield* decodeWhatsNew(rows[0])
      return { since: sinceOf(row), tell: row.tell_whats_new }
    }, Effect.orDie)

    const changeWhatsNew = Effect.fn("MemberRepository.changeWhatsNew")(function* (
      id: MemberId,
      { seen, tell }: WhatsNewChange
    ) {
      yield* sql`
        UPDATE members SET
          whats_new_seen = COALESCE(${seen ?? null}, whats_new_seen),
          tell_whats_new = COALESCE(${tell ?? null}, tell_whats_new)
        WHERE id = ${id}
      `
    }, Effect.orDie)

    return MemberRepository.of({ signIn, find, whatsNew, changeWhatsNew })
  })
)
