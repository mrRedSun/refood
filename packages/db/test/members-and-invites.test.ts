import { assert, describe, layer } from "@effect/vitest"
import { DateTime, Duration, Effect, Exit, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"
import {
  type AlreadyInHousehold,
  BodyProfile,
  type HouseholdId,
  type InviteNotFound,
  type InviteUnusable,
  type MemberId
} from "@refood/domain"
import {
  HouseholdRepository,
  HouseholdRepositoryLive,
  HouseholdScope,
  InviteRepository,
  InviteRepositoryLive,
  MemberRepository,
  MemberRepositoryLive,
  SessionRepository,
  SessionRepositoryLive,
  SignInAttemptRepository,
  SignInAttemptRepositoryLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const Repositories = Layer.mergeAll(
  MemberRepositoryLive,
  SessionRepositoryLive,
  SignInAttemptRepositoryLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive
).pipe(Layer.provideMerge(TestDatabase))

const signIn = (subject: string, displayName: string) =>
  Effect.flatMap(MemberRepository, (members) => members.signIn({ subject, displayName, locale: "uk" }))

const inHousehold = (memberId: MemberId, householdId: HouseholdId) =>
  Effect.provideService(HouseholdScope, { memberId, householdId })

const hoursFromNow = (hours: number) => Effect.map(DateTime.now, DateTime.addDuration(Duration.hours(hours)))

const createHousehold = (memberId: MemberId, name: string) =>
  Effect.flatMap(HouseholdRepository, (households) => households.create(memberId, name))

const invite = (memberId: MemberId, householdId: HouseholdId, tokenHash: string) =>
  Effect.gen(function* () {
    const invites = yield* InviteRepository
    return yield* invites
      .create({ tokenHash, expiresAt: yield* hoursFromNow(72) })
      .pipe(inHousehold(memberId, householdId))
  })

const accept = (tokenHash: string, memberId: MemberId) =>
  Effect.flatMap(InviteRepository, (invites) => invites.accept(tokenHash, memberId))

/** Why an acceptance was refused: the token rule's reason, or the error's tag. */
const refusal = <A, R>(
  effect: Effect.Effect<A, InviteNotFound | InviteUnusable | AlreadyInHousehold, R>
): Effect.Effect<string, never, R> =>
  Effect.flip(effect).pipe(
    Effect.map((error) => (error._tag === "InviteUnusable" ? error.reason : error._tag)),
    Effect.orDie
  )

describe.skipIf(!hasTestDatabase)("Members, sessions, Households and invites", () => {
  layer(Repositories)((it) => {
    it.effect("create a Member on the first sign-in only, with no Household", () =>
      Effect.gen(function* () {
        const first = yield* signIn("subject-olena", "Олена")
        const again = yield* signIn("subject-olena", "Олена Коваль")
        assert.strictEqual(again.id, first.id)
        assert.strictEqual(again.displayName, "Олена")
        assert.isTrue(Option.isNone(first.householdId))
        const members = yield* MemberRepository
        assert.deepStrictEqual(yield* members.find(first.id), Option.some(first))
      })
    )

    it.effect("find a session until it expires, and not after sign-out", () =>
      Effect.gen(function* () {
        const member = yield* signIn("subject-taras", "Тарас")
        const sessions = yield* SessionRepository
        yield* sessions.create({ tokenHash: "session-1", memberId: member.id, expiresAt: yield* hoursFromNow(1) })
        yield* sessions.create({ tokenHash: "session-2", memberId: member.id, expiresAt: yield* hoursFromNow(1) })
        assert.deepStrictEqual(yield* sessions.find("session-1"), Option.some(member))
        assert.isTrue(Option.isNone(yield* sessions.find("another-token")))
        yield* sessions.remove("session-2")
        assert.isTrue(Option.isNone(yield* sessions.find("session-2")))
        yield* TestClock.adjust("1 hour")
        assert.isTrue(Option.isNone(yield* sessions.find("session-1")))
      })
    )

    it.effect("hand a sign-in attempt back once, and not after it expires", () =>
      Effect.gen(function* () {
        const attempts = yield* SignInAttemptRepository
        const attempt = {
          state: "s".repeat(43),
          nonce: "n".repeat(43),
          codeVerifier: "v".repeat(43),
          returnTo: "/invite/abc",
          expiresAt: yield* hoursFromNow(1)
        }
        yield* attempts.begin("browser-1", attempt)
        assert.deepStrictEqual(yield* attempts.take("browser-1"), Option.some(attempt))
        assert.isTrue(Option.isNone(yield* attempts.take("browser-1")))
        yield* attempts.begin("browser-2", attempt)
        yield* TestClock.adjust("2 hours")
        assert.isTrue(Option.isNone(yield* attempts.take("browser-2")))
      })
    )

    it.effect("refuse a sign-in attempt that returns to another site", () =>
      Effect.gen(function* () {
        const attempts = yield* SignInAttemptRepository
        const exit = yield* Effect.exit(
          attempts.begin("browser-3", {
            state: "s".repeat(43),
            nonce: "n".repeat(43),
            codeVerifier: "v".repeat(43),
            returnTo: "//elsewhere.example",
            expiresAt: yield* hoursFromNow(1)
          })
        )
        assert.isTrue(Exit.isFailure(exit))
      })
    )

    it.effect("create a Household for a Member without one, and only one", () =>
      Effect.gen(function* () {
        const member = yield* signIn("subject-maria", "Марія")
        const view = yield* createHousehold(member.id, "Дім")
        assert.strictEqual(view.household.name, "Дім")
        assert.deepStrictEqual(
          view.members.map((profile) => profile.id),
          [member.id]
        )
        const error = yield* Effect.flip(createHousehold(member.id, "Дача"))
        assert.strictEqual(error._tag, "AlreadyInHousehold")
      })
    )

    it.effect("show the Household its Members without anyone's body data", () =>
      Effect.gen(function* () {
        const member = yield* signIn("subject-ivan", "Іван")
        const view = yield* createHousehold(member.id, "Квартира")
        const sql = yield* SqlClient.SqlClient
        const body = yield* Schema.encodeEffect(BodyProfile)({
          sex: "male",
          ageYears: 40,
          weightKg: 80,
          heightCm: 180,
          activity: "light"
        })
        yield* sql`
          INSERT INTO member_private (member_id, body, daily_kcal_override)
          VALUES (${member.id}, ${JSON.stringify(body)}::jsonb, 2100)
        `
        const households = yield* HouseholdRepository
        const current = yield* households.current.pipe(inHousehold(member.id, view.household.id))
        const json = JSON.stringify(current)
        assert.notInclude(json, "weightKg")
        assert.notInclude(json, "2100")
        assert.isTrue(Option.isNone(current.members[0]?.dailyKcalTarget ?? Option.some(0)))
      })
    )

    it.effect("join an invitee to the Household once, and refuse the invite afterwards", () =>
      Effect.gen(function* () {
        const host = yield* signIn("subject-host-1", "Ганна")
        const view = yield* createHousehold(host.id, "Родинне")
        const created = yield* invite(host.id, view.household.id, "invite-1")
        assert.strictEqual(created.status, "Open")

        const invites = yield* InviteRepository
        const preview = yield* invites.preview("invite-1")
        assert.deepStrictEqual(
          Option.map(preview, (value) => [value.household.name, value.inviterName]),
          Option.some(["Родинне", "Ганна"])
        )
        assert.isTrue(Option.isNone(yield* invites.preview("no-such-invite")))

        const guest = yield* signIn("subject-guest-1", "Петро")
        assert.strictEqual(yield* accept("invite-1", guest.id), view.household.id)
        const members = yield* MemberRepository
        const joined = yield* members.find(guest.id)
        assert.deepStrictEqual(
          Option.flatMap(joined, (value) => value.householdId),
          Option.some(view.household.id)
        )

        const late = yield* signIn("subject-guest-2", "Остап")
        assert.strictEqual(yield* refusal(accept("invite-1", late.id)), "Used")
        const listed = yield* invites.list.pipe(inHousehold(host.id, view.household.id))
        assert.deepStrictEqual(
          listed.map((value) => value.status),
          ["Used"]
        )
      })
    )

    it.effect("let only one of two simultaneous acceptances of an invite through", () =>
      Effect.gen(function* () {
        const host = yield* signIn("subject-host-2", "Леся")
        const view = yield* createHousehold(host.id, "Гуртожиток")
        yield* invite(host.id, view.household.id, "invite-2")
        const first = yield* signIn("subject-race-1", "Андрій")
        const second = yield* signIn("subject-race-2", "Богдан")
        const exits = yield* Effect.all(
          [Effect.exit(accept("invite-2", first.id)), Effect.exit(accept("invite-2", second.id))],
          {
            concurrency: 2
          }
        )
        assert.strictEqual(exits.filter(Exit.isSuccess).length, 1)
      })
    )

    it.effect("refuse an expired or revoked invite, and an invitee already in a Household", () =>
      Effect.gen(function* () {
        const host = yield* signIn("subject-host-3", "Ірина")
        const view = yield* createHousehold(host.id, "Хата")
        const guest = yield* signIn("subject-guest-3", "Юрій")

        const revoked = yield* invite(host.id, view.household.id, "invite-revoked")
        const invites = yield* InviteRepository
        yield* invites.revoke(revoked.id).pipe(inHousehold(host.id, view.household.id))
        assert.strictEqual(yield* refusal(accept("invite-revoked", guest.id)), "Revoked")

        yield* invite(host.id, view.household.id, "invite-expired")
        yield* TestClock.adjust("72 hours")
        assert.strictEqual(yield* refusal(accept("invite-expired", guest.id)), "Expired")

        yield* invite(host.id, view.household.id, "invite-for-host")
        assert.strictEqual(yield* refusal(accept("invite-for-host", host.id)), "AlreadyInHousehold")
        const listed = yield* invites.list.pipe(inHousehold(host.id, view.household.id))
        assert.deepStrictEqual(listed.map((value) => value.status).sort(), ["Expired", "Open", "Revoked"])
      })
    )

    it.effect("keep one Household's invites out of another's reach", () =>
      Effect.gen(function* () {
        const host = yield* signIn("subject-host-4", "Софія")
        const view = yield* createHousehold(host.id, "Перша")
        const created = yield* invite(host.id, view.household.id, "invite-4")
        const stranger = yield* signIn("subject-stranger", "Микола")
        const other = yield* createHousehold(stranger.id, "Друга")
        const invites = yield* InviteRepository
        const asStranger = inHousehold(stranger.id, other.household.id)
        assert.deepStrictEqual(yield* invites.list.pipe(asStranger), [])
        const error = yield* Effect.flip(invites.revoke(created.id).pipe(asStranger))
        assert.strictEqual(error._tag, "InviteNotFound")
        const own = yield* invites.list.pipe(inHousehold(host.id, view.household.id))
        assert.deepStrictEqual(
          own.map((value) => [value.id, value.status]),
          [[created.id, "Open"]]
        )
      })
    )
  })
})
