import { HouseholdId, Locale, MemberId, SignedInMember } from "@refood/domain"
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
          yield* sql`SELECT id, display_name, locale, household_id FROM members WHERE id = ${id}`
        )
        return Option.map(Option.fromNullishOr(rows[0]), toSignedInMember)
      }).pipe(Effect.orDie)
    )

    return MemberRepository.of({ signIn, find })
  })
)
