import { Locale, type MemberId, PushSubscription, type PushSubscriptionRequest } from "@refood/domain"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"

/** One browser of a Member, and the language it shows refood in. */
export const SubscribedBrowser = Schema.Struct({ ...PushSubscription.fields, locale: Locale })
export type SubscribedBrowser = typeof SubscribedBrowser.Type

/**
 * The browsers that asked for notifications. Each hangs on the session it is signed in with, so the
 * Member is always the session's, and a session that ends takes its subscription along.
 */
export class PushSubscriptionRepository extends Context.Service<
  PushSubscriptionRepository,
  {
    /**
     * Keeps the browser under the session, in place of what the session or the browser had before.
     * Nothing is kept for a session that is over.
     */
    readonly put: (sessionHash: string, browser: PushSubscriptionRequest) => Effect.Effect<void>
    readonly remove: (sessionHash: string) => Effect.Effect<void>
    /** Forgets an address the push service says is gone. */
    readonly removeEndpoint: (endpoint: string) => Effect.Effect<void>
    /** The browsers a Member of a Household is signed in with now and wants notifications on, but for those of `except`. */
    readonly of: (memberId: MemberId, except?: readonly string[]) => Effect.Effect<readonly SubscribedBrowser[]>
  }
>()("@refood/db/PushSubscriptionRepository") {}

const decodeBrowsers = Schema.decodeUnknownEffect(Schema.Array(SubscribedBrowser))

export const PushSubscriptionRepositoryLive = Layer.effect(
  PushSubscriptionRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const put = Effect.fn("PushSubscriptionRepository.put")(
      (sessionHash: string, { auth, endpoint, locale, p256dh }: PushSubscriptionRequest) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const now = DateTime.toDateUtc(yield* DateTime.now)
              // Locked, so that two tabs take turns and a sign-out at the same moment comes before or after.
              const session = yield* sql`
                SELECT 1 FROM member_sessions WHERE token_hash = ${sessionHash} AND expires_at > ${now} FOR UPDATE
              `
              if (session.length === 0) return
              yield* sql`DELETE FROM push_subscriptions WHERE session_hash = ${sessionHash}`
              yield* sql`
                INSERT INTO push_subscriptions (session_hash, endpoint, p256dh, auth, locale, created_at)
                VALUES (${sessionHash}, ${endpoint}, ${p256dh}, ${auth}, ${locale}, ${now})
                ON CONFLICT (endpoint) DO UPDATE SET
                  session_hash = excluded.session_hash, p256dh = excluded.p256dh, auth = excluded.auth,
                  locale = excluded.locale, created_at = excluded.created_at
              `
            })
          )
          .pipe(Effect.orDie)
    )

    const remove = Effect.fn("PushSubscriptionRepository.remove")((sessionHash: string) =>
      sql`DELETE FROM push_subscriptions WHERE session_hash = ${sessionHash}`.pipe(Effect.asVoid, Effect.orDie)
    )

    const removeEndpoint = Effect.fn("PushSubscriptionRepository.removeEndpoint")((endpoint: string) =>
      sql`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint}`.pipe(Effect.asVoid, Effect.orDie)
    )

    const of = Effect.fn("PushSubscriptionRepository.of")(function* (
      memberId: MemberId,
      except: readonly string[] = []
    ) {
      const now = DateTime.toDateUtc(yield* DateTime.now)
      return yield* decodeBrowsers(
        yield* sql`
          SELECT p.endpoint, p.p256dh, p.auth, p.locale
          FROM push_subscriptions p
          JOIN member_sessions s ON s.token_hash = p.session_hash
          JOIN members m ON m.id = s.member_id
          WHERE s.member_id = ${memberId} AND s.expires_at > ${now} AND m.left_at IS NULL
            ${except.length === 0 ? sql`` : sql`AND NOT ${sql.in("s.token_hash", except)}`}
          ORDER BY p.created_at, p.endpoint
        `
      )
    }, Effect.orDie)

    return PushSubscriptionRepository.of({ put, remove, removeEndpoint, of })
  })
)
