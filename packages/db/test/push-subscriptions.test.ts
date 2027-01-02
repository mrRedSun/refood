import { assert, describe, layer } from "@effect/vitest"
import type { MemberId } from "@refood/domain"
import { DateTime, Duration, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"
import {
  MemberRepository,
  MemberRepositoryLive,
  PushSubscriptionRepository,
  PushSubscriptionRepositoryLive,
  SessionRepository,
  SessionRepositoryLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const services = Layer.mergeAll(MemberRepositoryLive, SessionRepositoryLive, PushSubscriptionRepositoryLive).pipe(
  Layer.provideMerge(TestDatabase)
)

const browser = (name: string) => ({
  endpoint: `https://web.push.apple.com/${name}`,
  p256dh: `B${"a".repeat(86)}`,
  auth: "b".repeat(22),
  locale: "uk" as const
})

const member = (subject: string) =>
  Effect.flatMap(MemberRepository, (members) =>
    Effect.map(members.signIn({ subject, displayName: subject, locale: "uk" }), ({ id }) => id)
  )

const session = (memberId: MemberId, tokenHash: string) =>
  Effect.gen(function* () {
    const sessions = yield* SessionRepository
    const expiresAt = DateTime.addDuration(yield* DateTime.now, Duration.days(14))
    yield* sessions.create({ tokenHash, memberId, expiresAt })
    return tokenHash
  })

const endpointsOf = (memberId: MemberId) =>
  Effect.flatMap(PushSubscriptionRepository, (pushes) =>
    Effect.map(pushes.of(memberId), (browsers) => browsers.map(({ endpoint }) => endpoint.split("/").at(-1)))
  )

const rows = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.map(sql<{ n: number }>`SELECT count(*)::int AS n FROM push_subscriptions`, (all) => all[0]?.n)
)

describe.skipIf(!hasTestDatabase)("push subscriptions", () => {
  layer(services)((it) => {
    it.effect("are each Member's own, one for each browser", () =>
      Effect.gen(function* () {
        const pushes = yield* PushSubscriptionRepository
        const olena = yield* member("own-olena")
        const taras = yield* member("own-taras")
        yield* pushes.put(yield* session(olena, "own-phone"), browser("phone"))
        yield* pushes.put(yield* session(olena, "own-desk"), browser("desk"))
        yield* pushes.put(yield* session(taras, "own-his"), browser("his"))
        assert.sameMembers(yield* endpointsOf(olena), ["phone", "desk"])
        assert.deepStrictEqual(yield* pushes.of(taras), [browser("his")])
        assert.deepStrictEqual(yield* pushes.of(olena, ["own-phone", "own-his"]), [browser("desk")])
      })
    )

    it.effect("take the place of what the browser had, and follow it to whoever signs in next", () =>
      Effect.gen(function* () {
        const pushes = yield* PushSubscriptionRepository
        const olena = yield* member("move-olena")
        const taras = yield* member("move-taras")
        const first = yield* session(olena, "move-first")
        yield* pushes.put(first, browser("before"))
        yield* pushes.put(first, browser("after"))
        assert.deepStrictEqual(yield* endpointsOf(olena), ["after"])
        yield* pushes.put(first, { ...browser("after"), locale: "en" })
        assert.deepStrictEqual(yield* pushes.of(olena), [{ ...browser("after"), locale: "en" }])
        yield* pushes.put(yield* session(taras, "move-second"), browser("after"))
        assert.deepStrictEqual(yield* endpointsOf(olena), [])
        assert.deepStrictEqual(yield* endpointsOf(taras), ["after"])
      })
    )

    it.effect("keep one when two tabs send it at once", () =>
      Effect.gen(function* () {
        const pushes = yield* PushSubscriptionRepository
        const olena = yield* member("tabs-olena")
        const hash = yield* session(olena, "tabs")
        yield* Effect.all(
          Array.from({ length: 4 }, () => pushes.put(hash, browser("tabs"))),
          { concurrency: 4 }
        )
        assert.deepStrictEqual(yield* endpointsOf(olena), ["tabs"])
      })
    )

    it.effect("end with the session, when turned off, and when the push service says so", () =>
      Effect.gen(function* () {
        const pushes = yield* PushSubscriptionRepository
        const sessions = yield* SessionRepository
        const olena = yield* member("end-olena")
        const before = yield* rows
        yield* pushes.put(yield* session(olena, "end-out"), browser("out"))
        yield* pushes.put(yield* session(olena, "end-off"), browser("off"))
        yield* pushes.put(yield* session(olena, "end-gone"), browser("gone"))
        yield* sessions.remove("end-out")
        assert.sameMembers(yield* endpointsOf(olena), ["off", "gone"])
        yield* pushes.remove("end-off")
        assert.deepStrictEqual(yield* endpointsOf(olena), ["gone"])
        yield* pushes.removeEndpoint(browser("gone").endpoint)
        assert.deepStrictEqual(yield* endpointsOf(olena), [])
        assert.strictEqual(yield* rows, before)
      })
    )

    it.effect("are not kept for a session that is over, nor used once it has expired", () =>
      Effect.gen(function* () {
        const pushes = yield* PushSubscriptionRepository
        const olena = yield* member("late-olena")
        const before = yield* rows
        yield* pushes.put("no-such-session", browser("nobody"))
        assert.strictEqual(yield* rows, before)
        const hash = yield* session(olena, "late")
        yield* pushes.put(hash, browser("late"))
        yield* TestClock.adjust("15 days")
        assert.deepStrictEqual(yield* endpointsOf(olena), [])
      })
    )
  })
})
