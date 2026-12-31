import {
  type Bucket,
  type BucketLimit,
  fullBucket,
  type MemberId,
  refill,
  takeToken,
  TranslationRateLimited
} from "@refood/domain"
import { Clock, Context, Duration, Effect, Layer, Ref } from "effect"

/**
 * How often translations may miss the cache, and so call the model. Matching a ShoppingList to
 * Silpo products takes from the same allowance.
 *
 * - Each Member: a burst of 20, then 60 an hour.
 * - Each client (the web app, later each MCP client): a burst of 300, then 1200 an hour, which
 *   bounds what all Members together can spend through one client.
 *
 * Cache hits are free. The buckets live in this process's memory, so a restart refills them and
 * each api process counts on its own; with one api process, as deployed today, that is the limit.
 */
export interface TranslationLimits {
  readonly member: BucketLimit
  readonly client: BucketLimit
}

export const defaultTranslationLimits: TranslationLimits = {
  member: { capacity: 20, refillPerHour: 60 },
  client: { capacity: 300, refillPerHour: 1200 }
}

/** Buckets kept before full ones are dropped; a dropped bucket comes back full, as it was. */
const maxBuckets = 10_000

type Outcome = ReturnType<typeof takeToken>

/** The client name of requests made by the web app with a session cookie. */
export const webClient = "web"

export class TranslationLimiter extends Context.Service<
  TranslationLimiter,
  {
    /** Takes one translation from the Member's and the client's allowance, or from neither. */
    readonly take: (memberId: MemberId, clientId: string) => Effect.Effect<void, TranslationRateLimited>
  }
>()("@refood/api/TranslationLimiter") {
  static readonly make = (limits: TranslationLimits) =>
    Effect.gen(function* () {
      const buckets = yield* Ref.make(new Map<string, Bucket>())

      const take = (memberId: MemberId, clientId: string) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          const keys = [`member:${memberId}`, `client:${clientId}`] as const
          const result = yield* Ref.modify(buckets, (current): readonly [Outcome, Map<string, Bucket>] => {
            const entries = [
              { bucket: current.get(keys[0]) ?? fullBucket(limits.member, now), limit: limits.member },
              { bucket: current.get(keys[1]) ?? fullBucket(limits.client, now), limit: limits.client }
            ]
            const outcome = takeToken(entries, now)
            if (outcome._tag === "Limited") {
              return [outcome, current] as const
            }
            const next = new Map(current)
            outcome.buckets.forEach((bucket, index) => next.set(keys[index] ?? "", bucket))
            if (next.size > maxBuckets) {
              for (const [key, bucket] of next) {
                const limit = key.startsWith("member:") ? limits.member : limits.client
                if (refill(bucket, limit, now).tokens >= limit.capacity) {
                  next.delete(key)
                }
              }
            }
            return [outcome, next] as const
          })
          if (result._tag === "Limited") {
            yield* Effect.fail(
              new TranslationRateLimited({
                retryAfterSeconds: Math.min(86_400, Math.ceil(Duration.toSeconds(result.retryAfter)))
              })
            )
          }
        })

      return TranslationLimiter.of({ take })
    })

  static readonly layer = Layer.effect(TranslationLimiter, TranslationLimiter.make(defaultTranslationLimits))
}
