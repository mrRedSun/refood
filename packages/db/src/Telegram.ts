import {
  checkOneTimeToken,
  type MemberId,
  type OneTimeTokenState,
  type SignedInMember,
  TelegramAccount,
  TelegramAlreadyLinked,
  telegramLinkLifetime,
  TelegramLinkNotFound,
  TelegramLinkUnusable,
  TelegramUserId
} from "@refood/domain"
import { Context, DateTime, Effect, Layer, Option, Result, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64Url } from "effect/encoding"
import { SqlClient } from "effect/sql"
import { createHash } from "node:crypto"
import { MemberRow, toSignedInMember } from "./Members.ts"

/** A link token as the confirm page needs it. */
export interface TelegramLinkPreview {
  readonly account: TelegramAccount
  readonly state: OneTimeTokenState
}

/**
 * Telegram account links. The raw token leaves only through `issue`; the database keeps its hash,
 * so a copy of the table links nothing.
 */
export class TelegramLinkRepository extends Context.Service<
  TelegramLinkRepository,
  {
    /** A new single-use token for this Telegram account. It replaces any earlier one. */
    readonly issue: (account: TelegramAccount) => Effect.Effect<string>
    readonly preview: (token: string) => Effect.Effect<Option.Option<TelegramLinkPreview>>
    /** Links the token's Telegram account to the Member and spends the token, in one transaction. */
    readonly confirm: (
      token: string,
      memberId: MemberId
    ) => Effect.Effect<TelegramAccount, TelegramLinkNotFound | TelegramLinkUnusable | TelegramAlreadyLinked>
    readonly memberFor: (userId: TelegramUserId) => Effect.Effect<Option.Option<SignedInMember>>
    readonly list: (memberId: MemberId) => Effect.Effect<readonly TelegramAccount[]>
    /** Removes the account's link, whoever holds it. For `/unlink`, sent by the account itself. */
    readonly unlinkAccount: (userId: TelegramUserId) => Effect.Effect<boolean>
    /** Removes one of the Member's own links. */
    readonly unlink: (memberId: MemberId, userId: TelegramUserId) => Effect.Effect<void, TelegramLinkNotFound>
  }
>()("@refood/db/TelegramLinkRepository") {}

/** Postgres gives a bigint as text. */
const StoredUserId = Schema.NumberFromString.pipe(Schema.decodeTo(TelegramUserId))

const AccountRow = Schema.Struct({
  telegram_user_id: StoredUserId,
  telegram_username: Schema.NullOr(Schema.NonEmptyString),
  display_name: Schema.NonEmptyString
})

const TokenRow = Schema.Struct({
  ...AccountRow.fields,
  expires_at: Schema.DateTimeUtcFromDate,
  used_at: Schema.NullOr(Schema.DateTimeUtcFromDate)
})

const decodeAccounts = Schema.decodeUnknownEffect(Schema.Array(AccountRow))
const decodeTokens = Schema.decodeUnknownEffect(Schema.Array(TokenRow))
const decodeMembers = Schema.decodeUnknownEffect(Schema.Array(MemberRow))

const accountOf = (row: typeof AccountRow.Type): TelegramAccount => ({
  userId: row.telegram_user_id,
  username: Option.fromNullOr(row.telegram_username),
  displayName: row.display_name
})

const stateOf = (row: typeof TokenRow.Type): OneTimeTokenState => ({
  expiresAt: row.expires_at,
  usedAt: Option.fromNullOr(row.used_at),
  revokedAt: Option.none()
})

const hashOf = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex")

export const TelegramLinkRepositoryLive = Layer.effect(
  TelegramLinkRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const random = yield* SecureRandom.SecureRandom
    const defects = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die, PlatformError: Effect.die }))

    const issue = Effect.fn("TelegramLinkRepository.issue")((account: TelegramAccount) =>
      Effect.gen(function* () {
        const token = Base64Url.encode(yield* random.randomBytes(32))
        const now = yield* DateTime.now
        const expiresAt = DateTime.addDuration(now, telegramLinkLifetime)
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              DELETE FROM telegram_link_tokens
              WHERE telegram_user_id = ${account.userId} OR expires_at <= ${DateTime.toDateUtc(now)}
            `
            yield* sql`
              INSERT INTO telegram_link_tokens
                (token_hash, telegram_user_id, telegram_username, display_name, created_at, expires_at)
              VALUES (${hashOf(token)}, ${account.userId}, ${Option.getOrNull(account.username)},
                ${account.displayName}, ${DateTime.toDateUtc(now)}, ${DateTime.toDateUtc(expiresAt)})
            `
          })
        )
        return token
      }).pipe(defects)
    )

    const readToken = (token: string, lock: boolean) =>
      Effect.flatMap(
        lock
          ? sql`SELECT telegram_user_id::text AS telegram_user_id, telegram_username, display_name, expires_at, used_at
                FROM telegram_link_tokens WHERE token_hash = ${hashOf(token)} FOR UPDATE`
          : sql`SELECT telegram_user_id::text AS telegram_user_id, telegram_username, display_name, expires_at, used_at
                FROM telegram_link_tokens WHERE token_hash = ${hashOf(token)}`,
        decodeTokens
      ).pipe(Effect.map((rows) => Option.fromNullishOr(rows[0])))

    const preview = Effect.fn("TelegramLinkRepository.preview")((token: string) =>
      readToken(token, false).pipe(
        Effect.map(Option.map((row): TelegramLinkPreview => ({ account: accountOf(row), state: stateOf(row) }))),
        defects
      )
    )

    const confirm = Effect.fn("TelegramLinkRepository.confirm")((token: string, memberId: MemberId) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const now = yield* DateTime.now
            const row = yield* readToken(token, true).pipe(
              Effect.flatMap((found) => Effect.fromOption(found)),
              Effect.catchTag("NoSuchElementError", () => Effect.fail(new TelegramLinkNotFound()))
            )
            const usable = checkOneTimeToken(stateOf(row), now)
            if (Result.isFailure(usable)) {
              yield* new TelegramLinkUnusable({ reason: usable.failure })
            }
            const account = accountOf(row)
            const inserted = yield* sql`
              INSERT INTO telegram_links (telegram_user_id, member_id, telegram_username, display_name, linked_at)
              VALUES (${account.userId}, ${memberId}, ${row.telegram_username}, ${row.display_name}, ${DateTime.toDateUtc(now)})
              ON CONFLICT (telegram_user_id) DO NOTHING
              RETURNING telegram_user_id
            `
            if (inserted.length === 0) {
              yield* new TelegramAlreadyLinked()
            }
            yield* sql`
              UPDATE telegram_link_tokens SET used_at = ${DateTime.toDateUtc(now)} WHERE token_hash = ${hashOf(token)}
            `
            return account
          })
        )
        .pipe(defects)
    )

    const memberFor = Effect.fn("TelegramLinkRepository.memberFor")((userId: TelegramUserId) =>
      sql`
        SELECT m.id, m.display_name, m.locale, m.household_id
        FROM telegram_links l JOIN members m ON m.id = l.member_id
        WHERE l.telegram_user_id = ${userId} AND m.left_at IS NULL
      `.pipe(
        Effect.flatMap(decodeMembers),
        Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), toSignedInMember)),
        defects
      )
    )

    const list = Effect.fn("TelegramLinkRepository.list")((memberId: MemberId) =>
      sql`
        SELECT telegram_user_id::text AS telegram_user_id, telegram_username, display_name
        FROM telegram_links WHERE member_id = ${memberId} ORDER BY linked_at, telegram_user_id
      `.pipe(
        Effect.flatMap(decodeAccounts),
        Effect.map((rows) => rows.map(accountOf)),
        defects
      )
    )

    const unlinkAccount = Effect.fn("TelegramLinkRepository.unlinkAccount")((userId: TelegramUserId) =>
      sql`DELETE FROM telegram_links WHERE telegram_user_id = ${userId} RETURNING telegram_user_id`.pipe(
        Effect.map((rows) => rows.length > 0),
        defects
      )
    )

    const unlink = Effect.fn("TelegramLinkRepository.unlink")((memberId: MemberId, userId: TelegramUserId) =>
      sql`
        DELETE FROM telegram_links WHERE telegram_user_id = ${userId} AND member_id = ${memberId}
        RETURNING telegram_user_id
      `.pipe(
        defects,
        Effect.flatMap((rows) => (rows.length > 0 ? Effect.void : Effect.fail(new TelegramLinkNotFound())))
      )
    )

    return TelegramLinkRepository.of({ issue, preview, confirm, memberFor, list, unlinkAccount, unlink })
  })
)
