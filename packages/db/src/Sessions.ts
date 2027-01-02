import type { MemberId, SignedInMember } from "@refood/domain"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { MemberRow, toSignedInMember } from "./Members.ts"

/**
 * Web sessions. The database keeps only the SHA-256 of each session token, so a copy of the table
 * opens no session; the token itself lives in the browser's cookie.
 */
export class SessionRepository extends Context.Service<
  SessionRepository,
  {
    readonly create: (session: {
      readonly tokenHash: string
      readonly memberId: MemberId
      readonly expiresAt: DateTime.Utc
    }) => Effect.Effect<void>
    /** The Member whose session this is, while it has not expired. */
    readonly find: (tokenHash: string) => Effect.Effect<Option.Option<SignedInMember>>
    readonly remove: (tokenHash: string) => Effect.Effect<void>
  }
>()("@refood/db/SessionRepository") {}

const decodeMembers = Schema.decodeUnknownEffect(Schema.Array(MemberRow))

export const SessionRepositoryLive = Layer.effect(
  SessionRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const create = Effect.fn("SessionRepository.create")(
      (session: { readonly tokenHash: string; readonly memberId: MemberId; readonly expiresAt: DateTime.Utc }) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now
          yield* sql`
            INSERT INTO member_sessions (token_hash, member_id, created_at, expires_at)
            VALUES (${session.tokenHash}, ${session.memberId}, ${DateTime.toDateUtc(now)},
              ${DateTime.toDateUtc(session.expiresAt)})
          `
        }).pipe(Effect.orDie)
    )

    const find = Effect.fn("SessionRepository.find")((tokenHash: string) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now
        const rows = yield* decodeMembers(
          yield* sql`
            SELECT m.id, m.display_name, m.locale, m.household_id
            FROM member_sessions s JOIN members m ON m.id = s.member_id
            WHERE s.token_hash = ${tokenHash} AND s.expires_at > ${DateTime.toDateUtc(now)} AND m.left_at IS NULL
          `
        )
        return Option.map(Option.fromNullishOr(rows[0]), toSignedInMember)
      }).pipe(Effect.orDie)
    )

    const remove = Effect.fn("SessionRepository.remove")((tokenHash: string) =>
      sql`DELETE FROM member_sessions WHERE token_hash = ${tokenHash}`.pipe(Effect.asVoid, Effect.orDie)
    )

    return SessionRepository.of({ create, find, remove })
  })
)

/** An OIDC sign-in between the redirect to the identity provider and its callback. */
export interface SignInAttempt {
  readonly state: string
  readonly nonce: string
  readonly codeVerifier: string
  /** A path on this app to return to afterwards. */
  readonly returnTo: string
  readonly expiresAt: DateTime.Utc
}

const AttemptRow = Schema.Struct({
  state: Schema.String,
  nonce: Schema.String,
  code_verifier: Schema.String,
  return_to: Schema.String,
  expires_at: Schema.DateTimeUtcFromDate
})

/**
 * Sign-ins in progress, keyed by the SHA-256 of a random value in the browser's cookie, so the
 * callback completes only in the browser that started it. `take` removes the attempt, so a
 * callback can be completed once.
 */
export class SignInAttemptRepository extends Context.Service<
  SignInAttemptRepository,
  {
    readonly begin: (browserHash: string, attempt: SignInAttempt) => Effect.Effect<void>
    /** Removes and returns the attempt, unless it has expired. */
    readonly take: (browserHash: string) => Effect.Effect<Option.Option<SignInAttempt>>
  }
>()("@refood/db/SignInAttemptRepository") {}

export const SignInAttemptRepositoryLive = Layer.effect(
  SignInAttemptRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const begin = Effect.fn("SignInAttemptRepository.begin")((browserHash: string, attempt: SignInAttempt) =>
      Effect.gen(function* () {
        const now = DateTime.toDateUtc(yield* DateTime.now)
        yield* sql`DELETE FROM sign_in_attempts WHERE expires_at <= ${now}`
        yield* sql`
          INSERT INTO sign_in_attempts (browser_hash, state, nonce, code_verifier, return_to, created_at, expires_at)
          VALUES (${browserHash}, ${attempt.state}, ${attempt.nonce}, ${attempt.codeVerifier}, ${attempt.returnTo},
            ${now}, ${DateTime.toDateUtc(attempt.expiresAt)})
          ON CONFLICT (browser_hash) DO UPDATE SET
            state = excluded.state, nonce = excluded.nonce, code_verifier = excluded.code_verifier,
            return_to = excluded.return_to, created_at = excluded.created_at, expires_at = excluded.expires_at
        `
      }).pipe(Effect.orDie)
    )

    const take = Effect.fn("SignInAttemptRepository.take")((browserHash: string) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now
        const rows = yield* Schema.decodeUnknownEffect(Schema.Array(AttemptRow))(
          yield* sql`
            DELETE FROM sign_in_attempts WHERE browser_hash = ${browserHash}
            RETURNING state, nonce, code_verifier, return_to, expires_at
          `
        )
        return Option.fromNullishOr(rows[0]).pipe(
          Option.filter((row) => DateTime.isLessThan(now, row.expires_at)),
          Option.map((row): SignInAttempt => ({
            state: row.state,
            nonce: row.nonce,
            codeVerifier: row.code_verifier,
            returnTo: row.return_to,
            expiresAt: row.expires_at
          }))
        )
      }).pipe(Effect.orDie)
    )

    return SignInAttemptRepository.of({ begin, take })
  })
)
