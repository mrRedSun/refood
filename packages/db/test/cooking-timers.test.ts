import { assert, describe, layer } from "@effect/vitest"
import { HouseholdId, type MemberId, TimerReport } from "@refood/domain"
import { DateTime, Duration, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"
import {
  CookingTimerRepository,
  CookingTimerRepositoryLive,
  HouseholdRepository,
  HouseholdRepositoryLive,
  HouseholdScope,
  MemberRepository,
  MemberRepositoryLive,
  SessionRepository,
  SessionRepositoryLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const services = Layer.mergeAll(MemberRepositoryLive, SessionRepositoryLive, CookingTimerRepositoryLive).pipe(
  Layer.provideMerge(TestDatabase)
)

const reportOf = Schema.decodeUnknownSync(TimerReport)

/** What a browser whose clock is `fast` by so many ms says: each timer with the seconds it has left. */
const says = (
  session: string,
  revision: number,
  timers: Record<string, number>,
  { fast = 0, source = "cooking" }: { readonly fast?: number; readonly source?: string } = {}
) =>
  Effect.gen(function* () {
    const repository = yield* CookingTimerRepository
    const sentAt = DateTime.toEpochMillis(yield* DateTime.now) + fast
    yield* repository.report(
      session,
      reportOf({
        source,
        revision,
        sentAt,
        timers: Object.entries(timers).map(([key, left]) => ({
          key,
          endsAt: sentAt + left * 1000,
          cue: `Cue of ${key}`,
          dish: "Borshch",
          path: "/recipes/1/cook"
        }))
      })
    )
  })

/** The keys of the timers that ended and are told of now. */
const told = Effect.flatMap(CookingTimerRepository, (timers) =>
  Effect.map(timers.takeEnded(Duration.seconds(3)), (ended) =>
    ended.flatMap(({ end }) => (end._tag === "Browser" ? [end.key] : [])).toSorted()
  )
)

const signedIn = (subject: string) =>
  Effect.gen(function* () {
    const members = yield* MemberRepository
    const sessions = yield* SessionRepository
    const { id } = yield* members.signIn({ subject, displayName: subject, locale: "uk" })
    const expiresAt = DateTime.addDuration(yield* DateTime.now, Duration.days(14))
    yield* sessions.create({ tokenHash: subject, memberId: id, expiresAt })
    return id
  })

const joins = (memberId: MemberId, last: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const householdId = HouseholdId.make(`0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d4e0${last}`)
    yield* sql`INSERT INTO households (id, name) VALUES (${householdId}, 'Household')`
    yield* sql`UPDATE members SET household_id = ${householdId} WHERE id = ${memberId}`
    return householdId
  })

describe.skipIf(!hasTestDatabase)("a browser's cooking timers", () => {
  layer(services)((it) => {
    it.effect("are told of once, soon after they end, whichever process asks", () =>
      Effect.gen(function* () {
        const memberId = yield* signedIn("once")
        const timers = yield* CookingTimerRepository
        yield* says("once", 1, { pasta: 60, sauce: 90 })
        yield* TestClock.adjust("62 seconds")
        assert.deepStrictEqual(yield* told, [])
        yield* TestClock.adjust("1 second")
        const both = yield* Effect.all([timers.takeEnded(Duration.seconds(3)), timers.takeEnded(Duration.seconds(3))], {
          concurrency: 2
        })
        assert.deepStrictEqual(
          both.flat().map(({ at, memberId: who, words }) => ({ at, who, words })),
          [
            {
              at: { _tag: "Page", path: "/recipes/1/cook" },
              who: memberId,
              words: { cue: "Cue of pasta", dish: "Borshch" }
            }
          ]
        )
        yield* TestClock.adjust("30 seconds")
        assert.deepStrictEqual(yield* told, ["sauce"])
        assert.deepStrictEqual(yield* told, [])
      })
    )

    it.effect("follow the newest report, and an older one that comes after it changes nothing", () =>
      Effect.gen(function* () {
        yield* signedIn("order")
        yield* says("order", 5, { paused: 60, longer: 60, kept: 60 })
        yield* says("order", 7, { longer: 120, kept: 60 })
        yield* says("order", 6, { paused: 60, longer: 60, kept: 60 })
        yield* says("order", 7, { paused: 60 })
        yield* TestClock.adjust("65 seconds")
        assert.deepStrictEqual(yield* told, ["kept"])
        yield* TestClock.adjust("60 seconds")
        assert.deepStrictEqual(yield* told, ["longer"])
      })
    )

    it.effect("of two reports sent at once, leave what the newer one says", () =>
      Effect.gen(function* () {
        yield* signedIn("race")
        yield* Effect.all(
          [1, 2, 3, 4, 5, 6].map((revision) => says("race", revision, { [`r${String(revision)}`]: 60 })),
          { concurrency: 6 }
        )
        yield* TestClock.adjust("65 seconds")
        assert.deepStrictEqual(yield* told, ["r6"])
      })
    )

    it.effect("are not told of again when a later report still names them", () =>
      Effect.gen(function* () {
        yield* signedIn("again")
        const timers = yield* CookingTimerRepository
        const now = DateTime.toEpochMillis(yield* DateTime.now)
        const repeated = (revision: number, sentAt: number) =>
          timers.report(
            "again",
            reportOf({
              source: "cooking",
              revision,
              sentAt,
              timers: [{ key: "rice", endsAt: now + 60_000, cue: "", dish: "", path: "/" }]
            })
          )
        yield* repeated(1, now)
        yield* TestClock.adjust("65 seconds")
        assert.deepStrictEqual(yield* told, ["rice"])
        // The second comes from a clock that was set back, so the end looks still to come.
        yield* repeated(2, now + 65_000)
        yield* repeated(3, now + 30_000)
        yield* says("again", 4, {})
        yield* repeated(5, now + 30_000)
        yield* TestClock.adjust("65 seconds")
        assert.deepStrictEqual(yield* told, [])
      })
    )

    it.effect("end by the server's clock, however wrong the browser's is", () =>
      Effect.gen(function* () {
        yield* signedIn("clock")
        yield* says("clock", 1, { ahead: 60 }, { fast: 3_600_000, source: "cooking" })
        yield* says("clock", 1, { behind: 60 }, { fast: -3_600_000, source: "recipe-a" })
        yield* TestClock.adjust("55 seconds")
        assert.deepStrictEqual(yield* told, [])
        yield* TestClock.adjust("10 seconds")
        assert.deepStrictEqual(yield* told, ["ahead", "behind"])
      })
    )

    it.effect("are not told of minutes late, nor when they had ended before they were reported", () =>
      Effect.gen(function* () {
        yield* signedIn("late")
        yield* says("late", 1, { missed: 60, barely: 120, over: -1, never: 200_000 })
        yield* TestClock.adjust("361 seconds")
        assert.deepStrictEqual(yield* told, ["barely"])
      })
    )

    it.effect("of one place in the browser stay when another has none", () =>
      Effect.gen(function* () {
        yield* signedIn("places")
        yield* says("places", 1, { soup: 60 }, { source: "cooking" })
        yield* says("places", 2, {}, { source: "recipe-a" })
        yield* TestClock.adjust("65 seconds")
        assert.deepStrictEqual(yield* told, ["soup"])
      })
    )

    it.effect("are kept for a limited number of places in one browser", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* signedIn("many")
        yield* sql`
          INSERT INTO timer_reports SELECT 'many', 'recipe-' || n, 1, now() FROM generate_series(1, 200) n
        `
        yield* says("many", 1, { new: 60 })
        yield* says("many", 2, { known: 60 }, { source: "recipe-7" })
        yield* TestClock.adjust("65 seconds")
        assert.deepStrictEqual(yield* told, ["known"])
      })
    )

    it.effect("end with the session: signed out, expired, unknown, or when the Member leaves", () =>
      Effect.gen(function* () {
        const sessions = yield* SessionRepository
        const sql = yield* SqlClient.SqlClient
        yield* signedIn("out")
        yield* says("out", 1, { out: 60 })
        yield* says("nobody", 1, { nobody: 60 })
        yield* sessions.remove("out")
        yield* says("out", 2, { out: 60 })

        const leaver = yield* signedIn("leaver")
        const householdId = yield* joins(leaver, "1")
        yield* says("leaver", 1, { leaver: 60 })
        yield* Effect.flatMap(HouseholdRepository, (households) => households.removeMember(leaver)).pipe(
          Effect.provide(HouseholdRepositoryLive),
          Effect.provideService(HouseholdScope, { memberId: leaver, householdId })
        )
        assert.deepStrictEqual(
          yield* sql`SELECT key FROM browser_timers WHERE session_hash IN ('out', 'nobody', 'leaver')`,
          []
        )

        yield* signedIn("expires")
        yield* TestClock.adjust(Duration.subtract(Duration.days(14), Duration.seconds(30)))
        yield* says("expires", 1, { expires: 20 })
        yield* TestClock.adjust("40 seconds")
        assert.deepStrictEqual(yield* told, [])
      })
    )
  })
})
