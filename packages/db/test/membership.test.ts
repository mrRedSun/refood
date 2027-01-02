import { assert, describe, layer } from "@effect/vitest"
import { MemberNotFound, RecipeContent, TelegramUserId, type HouseholdId, type MemberId } from "@refood/domain"
import { DateTime, Duration, Effect, Layer, Option, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  HouseholdRepository,
  HouseholdRepositoryLive,
  HouseholdScope,
  InviteRepository,
  InviteRepositoryLive,
  McpAuthRepository,
  McpAuthRepositoryLive,
  MemberRepository,
  MemberRepositoryLive,
  purgeExpired,
  RecipeRepository,
  RecipeRepositoryLive,
  SessionRepository,
  SessionRepositoryLive,
  TelegramLinkRepository,
  TelegramLinkRepositoryLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const Repositories = Layer.mergeAll(
  MemberRepositoryLive,
  SessionRepositoryLive,
  HouseholdRepositoryLive,
  InviteRepositoryLive,
  McpAuthRepositoryLive,
  TelegramLinkRepositoryLive
).pipe(Layer.provideMerge(Layer.merge(TestDatabase, SecureRandom.layerWebCrypto)))

/** Recipes as a Member of `householdId` reads and writes them. */
const withRecipes =
  (memberId: MemberId, householdId: HouseholdId) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provide(
        RecipeRepositoryLive.pipe(Layer.provideMerge(Layer.succeed(HouseholdScope, { memberId, householdId })))
      ),
      Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" })
    )

const signIn = (subject: string, displayName: string) =>
  Effect.flatMap(MemberRepository, (members) => members.signIn({ subject, displayName, locale: "uk" }))

const as = (memberId: MemberId, householdId: HouseholdId) =>
  Effect.provideService(HouseholdScope, { memberId, householdId })

const soup = Schema.decodeUnknownSync(RecipeContent)({
  title: "Борщ",
  locale: "uk",
  servings: 4,
  ingredients: [],
  steps: []
})

// Each Household's Members get Telegram accounts of their own.
let telegramUsers = 7000

/** A Household of two, each with every way in that refood has. */
const household = (name: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const households = yield* HouseholdRepository
    const invites = yield* InviteRepository
    const first = yield* signIn(`subject-${name}-first`, "Оксана")
    const second = yield* signIn(`subject-${name}-second`, "Тарас")
    const { household } = yield* households.create(first.id, name)
    // The wall clock's, since the database compares it with its own now(); the test clock is at 1970.
    const expiresAt = DateTime.makeUnsafe(Date.now() + Duration.toMillis(Duration.hours(72)))
    yield* invites.create({ tokenHash: `invite-${name}-first`, expiresAt }).pipe(as(first.id, household.id))
    yield* invites.accept(`invite-${name}-first`, second.id)
    const base = telegramUsers
    telegramUsers += 10
    const telegram = (index: number) => base + index
    for (const [index, member] of [first, second].entries()) {
      yield* sql`
        INSERT INTO member_sessions (token_hash, member_id, expires_at)
        VALUES (${`session-${member.id}`}, ${member.id}, now() + interval '1 day')
      `
      yield* sql`
        INSERT INTO push_subscriptions (session_hash, endpoint, p256dh, auth, locale)
        VALUES (${`session-${member.id}`}, ${`https://web.push.apple.com/${member.id}`}, ${`B${"a".repeat(86)}`},
          ${"b".repeat(22)}, 'uk')
      `
      yield* sql`
        INSERT INTO personal_tokens (token_hash, member_id, name, scopes, created_at, expires_at)
        VALUES (${`token-${member.id}`}, ${member.id}, 'Laptop', 'recipes:read', now(), now() + interval '30 days')
      `
      yield* sql`
        INSERT INTO mcp_grants (member_id, client_id, client_name, scopes, resource, created_at)
        VALUES (${member.id}, ${`client-${member.id}`}, 'Desktop', 'recipes:read', 'https://refood.example/mcp', now())
      `
      yield* sql`
        INSERT INTO telegram_links (telegram_user_id, member_id)
        VALUES (${telegram(index + 1)}, ${member.id})
      `
      yield* sql`
        INSERT INTO silpo_connections (id, member_id, household_id, status, key_id, ciphertext)
        VALUES (gen_random_uuid(), ${member.id}, ${household.id}, 'Connected', 'key-1', 'eA==')
      `
      yield* sql`INSERT INTO member_private (member_id, body) VALUES (${member.id}, '{}')`
    }
    yield* invites.create({ tokenHash: `invite-${name}-second`, expiresAt }).pipe(as(second.id, household.id))
    const recipe = yield* Effect.flatMap(RecipeRepository, (recipes) => recipes.create(soup)).pipe(
      withRecipes(second.id, household.id)
    )
    return {
      household: household.id,
      first,
      second,
      recipe,
      telegram
    }
  })

/** Every way `member` could get in, as the app, MCP and the bot check them. */
const waysIn = (member: MemberId, telegramUser: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const session = yield* Effect.flatMap(SessionRepository, (sessions) => sessions.find(`session-${member}`))
    const token = yield* Effect.flatMap(McpAuthRepository, (mcp) => mcp.findPersonalToken(`token-${member}`))
    const found = yield* Effect.flatMap(MemberRepository, (members) => members.find(member))
    const telegram = yield* Effect.flatMap(TelegramLinkRepository, (links) =>
      links.memberFor(TelegramUserId.make(telegramUser))
    )
    const counts = yield* sql<{ grants: number; silpo: number; pushes: number }>`
      SELECT
        (SELECT count(*)::int FROM mcp_grants WHERE member_id = ${member}) AS grants,
        (SELECT count(*)::int FROM silpo_connections WHERE member_id = ${member}) AS silpo,
        (SELECT count(*)::int FROM push_subscriptions WHERE endpoint LIKE ${`%/${member}`}) AS pushes
    `
    return {
      session: Option.isSome(session),
      token: Option.isSome(token),
      member: Option.isSome(found),
      telegram: Option.isSome(telegram),
      grants: counts[0]?.grants,
      silpo: counts[0]?.silpo,
      pushes: counts[0]?.pushes
    }
  })

const open = { session: true, token: true, member: true, telegram: true, grants: 1, silpo: 1, pushes: 1 }
const closed = { session: false, token: false, member: false, telegram: false, grants: 0, silpo: 0, pushes: 0 }

const unusedInvites = (householdId: HouseholdId) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ token_hash: string }>`
      SELECT token_hash FROM household_invites
      WHERE household_id = ${householdId} AND used_at IS NULL AND expires_at > now()
      ORDER BY token_hash
    `.pipe(Effect.map((rows) => rows.map((row) => row.token_hash)))
  )

describe.skipIf(!hasTestDatabase)("Leaving a Household and removing a Member", () => {
  layer(Repositories)((it) => {
    it.effect("ends every way in of the Member who leaves at once, and none of the others'", () =>
      Effect.gen(function* () {
        const home = yield* household("leave")
        yield* Effect.flatMap(HouseholdRepository, (households) => households.removeMember(home.second.id)).pipe(
          as(home.second.id, home.household)
        )
        assert.deepStrictEqual(yield* waysIn(home.second.id, home.telegram(2)), closed)
        assert.deepStrictEqual(yield* waysIn(home.first.id, home.telegram(1)), open)

        const view = yield* Effect.flatMap(HouseholdRepository, (households) => households.current).pipe(
          as(home.first.id, home.household)
        )
        assert.deepStrictEqual(
          view.members.map((member) => member.displayName),
          ["Оксана"]
        )
        // What they wrote stays with the Household, and the invite they made no longer lets anyone in.
        const recipes = yield* Effect.flatMap(RecipeRepository, (repository) => repository.get(home.recipe.id)).pipe(
          withRecipes(home.first.id, home.household)
        )
        assert.strictEqual(recipes.content.title, "Борщ")
        assert.deepStrictEqual(yield* unusedInvites(home.household), [])
      })
    )

    it.effect("leaves a removed Member out of the dishes planned for some, keeping each dish planned", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const home = yield* household("eaters")
        const plan = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2e01"
        yield* sql`INSERT INTO weekly_plans (id, household_id, week_start) VALUES (${plan}, ${home.household}, '2027-06-07')`
        const slots = [
          ["0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2e11", [home.second.id]],
          ["0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2e12", [home.first.id, home.second.id]],
          ["0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2e13", null]
        ] as const
        for (const [id, eaters] of slots) {
          yield* sql`
            INSERT INTO meal_slots (id, weekly_plan_id, day, meal, servings, eaten_by)
            VALUES (${id}, ${plan}, 0, 'dinner', 2, ${eaters === null ? null : `{${eaters.join(",")}}`}::uuid[])
          `
        }
        yield* Effect.flatMap(HouseholdRepository, (households) => households.removeMember(home.second.id)).pipe(
          as(home.first.id, home.household)
        )
        const after = yield* sql<{ id: string; eaten_by: readonly string[] | null; version: number }>`
          SELECT id, eaten_by, version FROM meal_slots WHERE weekly_plan_id = ${plan} ORDER BY id
        `
        assert.deepStrictEqual(
          after.map((row) => [row.eaten_by, row.version]),
          [
            [null, 1],
            [[home.first.id], 1],
            [null, 0]
          ]
        )
      })
    )

    it.effect("lets any Member remove another, whose private data the clean-up then removes", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const home = yield* household("remove")
        yield* Effect.flatMap(HouseholdRepository, (households) => households.removeMember(home.first.id)).pipe(
          as(home.second.id, home.household)
        )
        assert.deepStrictEqual(yield* waysIn(home.first.id, home.telegram(1)), closed)
        assert.deepStrictEqual(yield* waysIn(home.second.id, home.telegram(2)), open)
        assert.deepStrictEqual(yield* unusedInvites(home.household), ["invite-remove-second"])

        yield* purgeExpired
        const kept = yield* sql<{ n: number }>`
          SELECT count(*)::int AS n FROM member_private WHERE member_id = ${home.first.id}
        `
        assert.strictEqual(kept[0]?.n, 0)
      })
    )

    it.effect("starts a new Member with no Household when someone who left signs in again", () =>
      Effect.gen(function* () {
        const home = yield* household("return")
        yield* Effect.flatMap(HouseholdRepository, (households) => households.removeMember(home.second.id)).pipe(
          as(home.first.id, home.household)
        )
        const again = yield* signIn("subject-return-second", "Тарас")
        assert.notStrictEqual(again.id, home.second.id)
        assert.isTrue(Option.isNone(again.householdId))
      })
    )

    it.effect("lets the last Member leave, keeping the Household and its Recipes for nobody", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const home = yield* household("last")
        const households = yield* HouseholdRepository
        yield* households.removeMember(home.second.id).pipe(as(home.first.id, home.household))
        yield* households.removeMember(home.first.id).pipe(as(home.first.id, home.household))
        assert.deepStrictEqual(yield* waysIn(home.first.id, home.telegram(1)), closed)
        assert.deepStrictEqual(yield* unusedInvites(home.household), [])
        const left = yield* sql<{ households: number; recipes: number }>`
          SELECT
            (SELECT count(*)::int FROM households WHERE id = ${home.household} AND deleted_at IS NULL) AS households,
            (SELECT count(*)::int FROM recipes WHERE household_id = ${home.household}) AS recipes
        `
        assert.deepStrictEqual(left[0], { households: 1, recipes: 1 })
      })
    )

    it.effect("refuses a Member of another Household, one who left already, and an unknown id", () =>
      Effect.gen(function* () {
        const home = yield* household("ours")
        const other = yield* household("theirs")
        const households = yield* HouseholdRepository
        const refused = (memberId: MemberId) =>
          Effect.flip(households.removeMember(memberId).pipe(as(home.first.id, home.household)))

        assert.instanceOf(yield* refused(other.first.id), MemberNotFound)
        assert.deepStrictEqual(yield* waysIn(other.first.id, other.telegram(1)), open)
        yield* households.removeMember(home.second.id).pipe(as(home.first.id, home.household))
        assert.instanceOf(yield* refused(home.second.id), MemberNotFound)
      })
    )
  })
})
