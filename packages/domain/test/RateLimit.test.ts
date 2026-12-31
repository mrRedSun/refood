import { assert, describe, it } from "@effect/vitest"
import { Duration } from "effect"
import { type Bucket, type BucketLimit, fullBucket, takeToken } from "../src/index.ts"

const member: BucketLimit = { capacity: 2, refillPerHour: 60 }
const client: BucketLimit = { capacity: 10, refillPerHour: 600 }
const minute = 60_000

const take = (buckets: readonly Bucket[], now: number) =>
  takeToken(
    buckets.map((bucket, index) => ({ bucket, limit: index === 0 ? member : client })),
    now
  )

describe("token buckets", () => {
  it("takes from every bucket until one runs dry, then says when to come back", () => {
    let buckets: readonly Bucket[] = [fullBucket(member, 0), fullBucket(client, 0)]
    for (let index = 0; index < 2; index++) {
      const result = take(buckets, 0)
      assert.strictEqual(result._tag, "Taken")
      if (result._tag === "Taken") buckets = result.buckets
    }
    const limited = take(buckets, 0)
    assert.strictEqual(limited._tag, "Limited")
    if (limited._tag === "Limited") assert.strictEqual(Duration.toMillis(limited.retryAfter), minute)
    // The client bucket kept its tokens: a refused take changes nothing.
    assert.strictEqual(buckets[1]?.tokens, 8)
  })

  it("refills with time, up to the capacity", () => {
    const empty: readonly Bucket[] = [
      { tokens: 0, at: 0 },
      { tokens: 0, at: 0 }
    ]
    assert.strictEqual(take(empty, minute / 2)._tag, "Limited")
    const later = take(empty, minute)
    assert.strictEqual(later._tag, "Taken")
    const muchLater = take(empty, 1_000 * minute)
    assert.strictEqual(muchLater._tag, "Taken")
    if (muchLater._tag === "Taken")
      assert.deepStrictEqual(
        muchLater.buckets.map((bucket) => bucket.tokens),
        [1, 9]
      )
  })
})
