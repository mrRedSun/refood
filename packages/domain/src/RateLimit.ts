import { Duration } from "effect"

/** A token bucket's limit: it holds at most `capacity` tokens and gains `refillPerHour` an hour. */
export interface BucketLimit {
  readonly capacity: number
  readonly refillPerHour: number
}

/** A bucket's state: how many tokens it held at `at`, in epoch milliseconds. */
export interface Bucket {
  readonly tokens: number
  readonly at: number
}

const hourMillis = 3_600_000

/** The bucket at `now`: refilled for the time since it was last seen, up to its capacity. */
export const refill = (bucket: Bucket, limit: BucketLimit, now: number): Bucket => ({
  tokens: Math.min(limit.capacity, bucket.tokens + (Math.max(0, now - bucket.at) * limit.refillPerHour) / hourMillis),
  at: Math.max(now, bucket.at)
})

/** A bucket that has not been used: full. */
export const fullBucket = (limit: BucketLimit, now: number): Bucket => ({ tokens: limit.capacity, at: now })

/** One bucket together with its limit. */
export interface LimitedBucket {
  readonly bucket: Bucket
  readonly limit: BucketLimit
}

/** How long until a bucket, already refilled to now, holds one whole token. */
const waitFor = ({ bucket, limit }: LimitedBucket): number => {
  if (bucket.tokens >= 1) {
    return 0
  }
  return limit.refillPerHour <= 0 ? Infinity : ((1 - bucket.tokens) * hourMillis) / limit.refillPerHour
}

/**
 * Takes one token from every bucket, or from none. When any bucket is short, the answer says how
 * long until all of them hold a token again, and the buckets stay as they were.
 */
export const takeToken = (
  buckets: readonly LimitedBucket[],
  now: number
):
  | { readonly _tag: "Taken"; readonly buckets: readonly Bucket[] }
  | { readonly _tag: "Limited"; readonly retryAfter: Duration.Duration } => {
  const refilled = buckets.map(({ bucket, limit }) => ({ bucket: refill(bucket, limit, now), limit }))
  const wait = Math.max(0, ...refilled.map(waitFor))
  if (wait > 0) {
    return { _tag: "Limited", retryAfter: Number.isFinite(wait) ? Duration.millis(Math.ceil(wait)) : Duration.infinity }
  }
  return { _tag: "Taken", buckets: refilled.map(({ bucket }) => ({ ...bucket, tokens: bucket.tokens - 1 })) }
}
