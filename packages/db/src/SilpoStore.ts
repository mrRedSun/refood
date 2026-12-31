import {
  type EncryptedSilpoTokens,
  HouseholdId,
  MemberId,
  SilpoClientRegistration,
  SilpoClientStore,
  type SilpoConnection,
  type SilpoConnectionId,
  SilpoCartAlreadyShared,
  SilpoConnectionGone,
  SilpoConnectionStore,
  SilpoRefreshBusy,
  SilpoRefreshInterrupted,
  SilpoRefreshLock,
  SilpoStoreUnavailable,
  StoredSilpoConnection
} from "@refood/domain"
import { PgClient } from "@effect/sql-pg"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import * as Reactivity from "effect/reactivity/Reactivity"
import { SqlClient, type SqlError } from "effect/sql"
import { DatabaseUrl } from "./Database.ts"

const Row = Schema.Struct({
  id: Schema.String,
  member_id: Schema.String,
  household_id: Schema.String,
  shared_with_household: Schema.Boolean,
  status: Schema.String,
  key_id: Schema.String,
  ciphertext: Schema.String
})

const toStored = (row: typeof Row.Type) =>
  Schema.decodeUnknownEffect(StoredSilpoConnection)({
    connection: {
      id: row.id,
      memberId: row.member_id,
      householdId: row.household_id,
      sharedWithHousehold: row.shared_with_household,
      status: row.status
    },
    tokens: { keyId: row.key_id, ciphertext: row.ciphertext }
  })

/**
 * `SilpoConnectionStore` over Postgres. It stores ciphertext and its key id only; only
 * `packages/silpo` decrypts. Creating a connection for a Member replaces their earlier one, and
 * tokens and settings are written by separate statements, so neither overwrites the other.
 */
export const SilpoConnectionStoreLive = Layer.effect(
  SilpoConnectionStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const unavailable = Effect.mapError((cause: unknown) => new SilpoStoreUnavailable({ cause }))

    // A row the domain could not have written is a defect, not an I/O failure.
    const one = (rows: readonly unknown[]) =>
      Effect.transposeOption(
        Option.map(Option.fromNullishOr(rows[0]), (row) =>
          Effect.orDie(Effect.flatMap(Schema.decodeUnknownEffect(Row)(row), toStored))
        )
      )

    const run = (statement: Effect.Effect<unknown, unknown>) => statement.pipe(Effect.asVoid, unavailable)

    /** The partial unique index on shared connections turns a second shared cart into a typed refusal. */
    const runSharing = (statement: Effect.Effect<unknown, SqlError.SqlError>) =>
      statement.pipe(
        Effect.asVoid,
        Effect.mapError((error) =>
          error.reason._tag === "UniqueViolation" && error.reason.constraint === "silpo_connections_one_shared_cart"
            ? new SilpoCartAlreadyShared()
            : new SilpoStoreUnavailable({ cause: error })
        )
      )

    return SilpoConnectionStore.of({
      get: Effect.fn("SilpoConnectionStore.get")((id: SilpoConnectionId) =>
        sql`SELECT * FROM silpo_connections WHERE id = ${id}`.pipe(Effect.flatMap(one), unavailable)
      ),
      forMember: Effect.fn("SilpoConnectionStore.forMember")((memberId: MemberId) =>
        sql`SELECT * FROM silpo_connections WHERE member_id = ${memberId}`.pipe(Effect.flatMap(one), unavailable)
      ),
      sharedFor: Effect.fn("SilpoConnectionStore.sharedFor")((householdId: HouseholdId) =>
        sql`
          SELECT c.* FROM silpo_connections c JOIN members m ON m.id = c.member_id
          WHERE c.household_id = ${householdId} AND c.shared_with_household AND m.left_at IS NULL
        `.pipe(Effect.flatMap(one), unavailable)
      ),
      create: Effect.fn("SilpoConnectionStore.create")((stored: StoredSilpoConnection) =>
        runSharing(sql`
          INSERT INTO silpo_connections (id, member_id, household_id, shared_with_household, status, key_id, ciphertext)
          VALUES (
            ${stored.connection.id}, ${stored.connection.memberId}, ${stored.connection.householdId},
            ${stored.connection.sharedWithHousehold}, ${stored.connection.status},
            ${stored.tokens.keyId}, ${stored.tokens.ciphertext}
          )
          ON CONFLICT (member_id) DO UPDATE SET
            id = excluded.id,
            household_id = excluded.household_id,
            shared_with_household = excluded.shared_with_household,
            status = excluded.status,
            key_id = excluded.key_id,
            ciphertext = excluded.ciphertext,
            refresh_started_at = NULL
        `)
      ),
      saveTokens: Effect.fn("SilpoConnectionStore.saveTokens")((id: SilpoConnectionId, tokens: EncryptedSilpoTokens) =>
        run(
          sql`UPDATE silpo_connections SET key_id = ${tokens.keyId}, ciphertext = ${tokens.ciphertext} WHERE id = ${id}`
        )
      ),
      setShared: Effect.fn("SilpoConnectionStore.setShared")((id: SilpoConnectionId, shared: boolean) =>
        runSharing(sql`UPDATE silpo_connections SET shared_with_household = ${shared} WHERE id = ${id}`)
      ),
      setStatus: Effect.fn("SilpoConnectionStore.setStatus")(
        (id: SilpoConnectionId, status: SilpoConnection["status"]) =>
          run(sql`UPDATE silpo_connections SET status = ${status} WHERE id = ${id}`)
      ),
      remove: Effect.fn("SilpoConnectionStore.remove")((id: SilpoConnectionId) =>
        run(sql`DELETE FROM silpo_connections WHERE id = ${id}`)
      )
    })
  })
)

/**
 * `SilpoRefreshLock` over Postgres: single-flight Silpo token refresh across processes
 * (docs/ARCHITECTURE.md, `packages/silpo`).
 *
 * `run` opens its own connection to Postgres, never one from the app's pool, so a slow Silpo or a
 * queue of waiting refreshes can't starve the repositories. On it, outside any transaction, it
 * takes a session advisory lock for the connection, waiting at most `lockTimeout`. It then marks
 * the refresh as started, runs `refresh` (the call to Silpo, which returns the new ciphertext),
 * stores the result and clears the mark, and only then unlocks and closes the connection. Closing
 * it releases the lock even if the unlock failed. A mark left by a process that died mid-refresh
 * is found by the next one and reported as `SilpoRefreshInterrupted`; a connection that no longer
 * exists is `SilpoConnectionGone`.
 */
export const SilpoRefreshLockLive = (options: { readonly lockTimeout: `${number} ms` }) =>
  Layer.effect(
    SilpoRefreshLock,
    Effect.gen(function* () {
      const url = yield* DatabaseUrl
      const unavailable = Effect.mapError((cause: unknown) => new SilpoStoreUnavailable({ cause }))

      const run = <E, R>(
        id: SilpoConnectionId,
        refresh: Effect.Effect<{ readonly keyId: string; readonly ciphertext: string }, E, R>
      ): Effect.Effect<
        void,
        E | SilpoRefreshBusy | SilpoRefreshInterrupted | SilpoConnectionGone | SilpoStoreUnavailable,
        R
      > =>
        Effect.scoped(
          Effect.gen(function* () {
            // One connection, closed when this scope ends.
            const sql = yield* unavailable(
              PgClient.makeClient({ url, applicationName: "refood-silpo-refresh", connectTimeout: "5 seconds" })
            )
            yield* unavailable(sql`SELECT set_config('lock_timeout', ${options.lockTimeout.replace(" ", "")}, false)`)
            yield* sql`SELECT pg_advisory_lock(hashtextextended(${id}, 0))`.pipe(
              Effect.mapError((error) =>
                error.reason._tag === "LockTimeoutError"
                  ? new SilpoRefreshBusy()
                  : new SilpoStoreUnavailable({ cause: error })
              )
            )
            yield* Effect.addFinalizer(() => Effect.ignore(sql`SELECT pg_advisory_unlock(hashtextextended(${id}, 0))`))
            const state = yield* unavailable(
              sql<{ started: boolean }>`
                SELECT refresh_started_at IS NOT NULL AS started FROM silpo_connections WHERE id = ${id}
              `
            )
            const row = state[0]
            if (row === undefined) {
              yield* Effect.fail(new SilpoConnectionGone())
            } else if (row.started) {
              yield* Effect.fail(new SilpoRefreshInterrupted())
            }
            yield* unavailable(sql`UPDATE silpo_connections SET refresh_started_at = now() WHERE id = ${id}`)
            // A typed failure from Silpo means the old refresh token was not used up, so the mark
            // is cleared. A defect or an interruption leaves it, since nobody knows what Silpo did.
            const tokens = yield* refresh.pipe(
              Effect.tapError(() =>
                Effect.ignore(sql`UPDATE silpo_connections SET refresh_started_at = NULL WHERE id = ${id}`)
              )
            )
            yield* unavailable(sql`
              UPDATE silpo_connections
              SET key_id = ${tokens.keyId}, ciphertext = ${tokens.ciphertext}, refresh_started_at = NULL
              WHERE id = ${id}
            `)
          }).pipe(Effect.provide(Reactivity.layer))
        )

      return SilpoRefreshLock.of({ run })
    })
  )

const ClientRow = Schema.Struct({
  issuer: Schema.NonEmptyString,
  client_id: Schema.NonEmptyString
})

/** `SilpoClientStore` over Postgres (`silpo_clients`) for Dynamic Client Registration. */
export const SilpoClientStoreLive = Layer.effect(
  SilpoClientStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const unavailable = Effect.mapError((cause: unknown) => new SilpoStoreUnavailable({ cause }))
    const decode = (row: unknown) =>
      Effect.orDie(
        Effect.flatMap(Schema.decodeUnknownEffect(ClientRow)(row), (value) =>
          Schema.decodeUnknownEffect(SilpoClientRegistration)({ issuer: value.issuer, clientId: value.client_id })
        )
      )

    return SilpoClientStore.of({
      get: Effect.fn("SilpoClientStore.get")((issuer: string) =>
        sql`SELECT issuer, client_id FROM silpo_clients WHERE issuer = ${issuer}`.pipe(
          Effect.flatMap((rows) => Effect.transposeOption(Option.map(Option.fromNullishOr(rows[0]), decode))),
          unavailable
        )
      ),
      saveIfAbsent: Effect.fn("SilpoClientStore.saveIfAbsent")((registration: SilpoClientRegistration) =>
        sql`
          INSERT INTO silpo_clients (issuer, client_id)
          VALUES (${registration.issuer}, ${registration.clientId})
          ON CONFLICT (issuer) DO NOTHING
        `.pipe(
          Effect.andThen(sql`SELECT issuer, client_id FROM silpo_clients WHERE issuer = ${registration.issuer}`),
          Effect.flatMap((rows) => decode(rows[0])),
          unavailable
        )
      )
    })
  })
)

/** One Silpo authorization in progress. The `state` and the session appear only as hashes. */
export interface SilpoAuthAttempt {
  readonly stateHash: string
  /** The hash of the session token that started it: only that browser may finish it. */
  readonly sessionHash: string
  readonly memberId: MemberId
  readonly householdId: HouseholdId
  readonly issuer: string
  readonly clientId: string
  readonly codeVerifier: string
  readonly returnTo: string
  readonly expiresAt: DateTime.Utc
}

const AttemptRow = Schema.Struct({
  state_hash: Schema.String,
  session_hash: Schema.String,
  member_id: MemberId,
  household_id: HouseholdId,
  issuer: Schema.String,
  client_id: Schema.String,
  code_verifier: Schema.String,
  return_to: Schema.String,
  expires_at: Schema.DateTimeUtcFromDate
})

/** Silpo authorizations in progress, each finished at most once. */
export class SilpoAuthAttemptRepository extends Context.Service<
  SilpoAuthAttemptRepository,
  {
    readonly save: (attempt: SilpoAuthAttempt) => Effect.Effect<void>
    /**
     * Removes and returns the attempt this session started with this `state`, unless it expired.
     * Another session's callback finds nothing and leaves the attempt in place.
     */
    readonly take: (
      stateHash: string,
      sessionHash: string,
      now: DateTime.Utc
    ) => Effect.Effect<Option.Option<SilpoAuthAttempt>>
  }
>()("@refood/db/SilpoAuthAttemptRepository") {}

const instant = (at: DateTime.Utc) => new Date(at.epochMilliseconds)

export const SilpoAuthAttemptRepositoryLive = Layer.effect(
  SilpoAuthAttemptRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const save = Effect.fn("SilpoAuthAttemptRepository.save")(function* (attempt: SilpoAuthAttempt) {
      yield* sql`
        INSERT INTO silpo_auth_attempts (
          state_hash, session_hash, member_id, household_id, issuer, client_id, code_verifier, return_to, expires_at
        )
        VALUES (
          ${attempt.stateHash}, ${attempt.sessionHash}, ${attempt.memberId}, ${attempt.householdId},
          ${attempt.issuer}, ${attempt.clientId}, ${attempt.codeVerifier}, ${attempt.returnTo},
          ${instant(attempt.expiresAt)}
        )
      `.pipe(Effect.orDie)
    })

    const take = Effect.fn("SilpoAuthAttemptRepository.take")(function* (
      stateHash: string,
      sessionHash: string,
      now: DateTime.Utc
    ) {
      const rows = yield* sql`
        DELETE FROM silpo_auth_attempts
        WHERE state_hash = ${stateHash} AND session_hash = ${sessionHash} AND expires_at > ${instant(now)}
        RETURNING state_hash, session_hash, member_id, household_id, issuer, client_id, code_verifier,
          return_to, expires_at
      `.pipe(Effect.orDie)
      const decoded = yield* Effect.transposeOption(
        Option.map(Option.fromNullishOr(rows[0]), Schema.decodeUnknownEffect(AttemptRow))
      ).pipe(Effect.orDie)
      return Option.map(decoded, (row) => ({
        stateHash: row.state_hash,
        sessionHash: row.session_hash,
        memberId: row.member_id,
        householdId: row.household_id,
        issuer: row.issuer,
        clientId: row.client_id,
        codeVerifier: row.code_verifier,
        returnTo: row.return_to,
        expiresAt: row.expires_at
      }))
    })

    return SilpoAuthAttemptRepository.of({ save, take })
  })
)
