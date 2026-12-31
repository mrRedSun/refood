import { assert, describe, it } from "@effect/vitest"
import { DateTime, Duration, Effect, Layer, Option } from "effect"
import { McpAuthRepository, McpAuthRepositoryLive, MemberRepository, MemberRepositoryLive } from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const services = Layer.mergeAll(McpAuthRepositoryLive, MemberRepositoryLive).pipe(Layer.provide(TestDatabase))

describe.skipIf(!hasTestDatabase)("McpAuthRepository on Postgres", () => {
  it.live("keeps codes and tokens single use, revocable and expiring", () =>
    Effect.gen(function* () {
      const repository = yield* McpAuthRepository
      const members = yield* MemberRepository
      const member = yield* members.signIn({ subject: "mcp-olena", displayName: "Olena", locale: "uk" })
      const now = yield* DateTime.now
      const later = DateTime.addDuration(now, Duration.hours(1))
      const past = DateTime.subtractDuration(now, Duration.hours(1))
      const scopes = ["recipes:read", "plan:read"] as const

      const client = { clientId: "dcr-1", clientName: "Script", redirectUris: ["http://127.0.0.1/cb"] }
      yield* repository.registerClient(client, later)
      yield* repository.registerClient({ ...client, clientId: "dcr-expired" }, past)
      assert.deepStrictEqual(Option.getOrNull(yield* repository.findClient("dcr-1")), client)
      assert.isTrue(Option.isNone(yield* repository.findClient("dcr-expired")))

      const request = {
        clientId: "dcr-1",
        clientName: "Script",
        redirectUri: "http://127.0.0.1/cb",
        state: Option.none<string>(),
        codeChallenge: "challenge",
        scopes,
        resource: "https://refood.test/mcp",
        expiresAt: later
      }
      yield* repository.saveRequest("request", request)
      assert.isTrue(Option.isSome(yield* repository.findRequest("request")))
      assert.isTrue(Option.isSome(yield* repository.takeRequest("request")))
      assert.isTrue(Option.isNone(yield* repository.takeRequest("request")))

      yield* repository.createGrant({ memberId: member.id, request, scopes, codeHash: "code", codeExpiresAt: later })
      const first = yield* Effect.fromOption(yield* repository.redeemCode("code"))
      const again = yield* Effect.fromOption(yield* repository.redeemCode("code"))
      assert.deepStrictEqual([first.reused, again.reused], [false, true])
      assert.deepStrictEqual(first.grant.scopes, scopes)

      yield* repository.issueTokens(first.grant.id, {
        accessHash: "access",
        accessExpiresAt: later,
        refreshHash: "refresh",
        refreshExpiresAt: later
      })
      assert.isTrue(Option.isSome(yield* repository.findAccessToken("access")))
      assert.isTrue(Option.isNone(yield* repository.findAccessToken("refresh")))
      const both = yield* Effect.all(
        [repository.redeemRefreshToken("refresh"), repository.redeemRefreshToken("refresh")],
        { concurrency: 2 }
      )
      assert.strictEqual(both.filter((found) => Option.exists(found, (value) => !value.reused)).length, 1)
      assert.strictEqual((yield* repository.listGrants(member.id)).length, 1)
      assert.isTrue(yield* repository.revokeMemberGrant(member.id, first.grant.id))
      assert.isTrue(Option.isNone(yield* repository.findAccessToken("access")))
      assert.strictEqual((yield* repository.listGrants(member.id)).length, 0)

      const personal = { memberId: member.id, name: "cli", scopes }
      const token = yield* repository.createPersonalToken({ ...personal, tokenHash: "pat", expiresAt: later })
      assert.isTrue(Option.isSome(yield* repository.findPersonalToken("pat")))
      const other = yield* members.signIn({ subject: "mcp-other", displayName: "Ivan", locale: "en" })
      assert.isFalse(yield* repository.revokePersonalToken(other.id, token.id))
      assert.isFalse(yield* repository.revokeMemberGrant(other.id, first.grant.id))
      assert.isTrue(yield* repository.revokePersonalToken(member.id, token.id))
      assert.isTrue(Option.isNone(yield* repository.findPersonalToken("pat")))
      const soon = DateTime.addDuration(yield* DateTime.now, Duration.millis(500))
      yield* repository.createPersonalToken({ ...personal, tokenHash: "brief", expiresAt: soon })
      yield* Effect.sleep("700 millis")
      assert.isTrue(Option.isNone(yield* repository.findPersonalToken("brief")))
    }).pipe(Effect.provide(services))
  )
})
