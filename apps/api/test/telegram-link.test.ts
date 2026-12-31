import { assert, describe, it } from "@effect/vitest"
import { MemberId, TelegramUserId } from "@refood/domain"
import { DateTime, Duration, Effect, Option } from "effect"
import { randomBytes, randomUUID } from "node:crypto"
import { hashToken } from "../src/Tokens.ts"
import { addSession, emptyState, type FakeState } from "./support/Fakes.ts"
import { makeTestApp } from "./support/TestApp.ts"

const member = (state: FakeState, name: string) =>
  Effect.gen(function* () {
    const id = MemberId.make(randomUUID())
    state.members.set(id, { subject: `subject-${name}`, displayName: name, locale: "en", householdId: Option.none() })
    const session = randomBytes(32).toString("base64url")
    yield* addSession(state, id, hashToken(session))
    return { id, session }
  })

/** A link token as the bot would have issued it to this Telegram account. */
const issued = (state: FakeState, expiresIn: Duration.Duration = Duration.minutes(10)) =>
  Effect.map(DateTime.now, (now) => {
    const token = randomBytes(32).toString("base64url")
    const account = { userId: TelegramUserId.make(777), username: Option.some("mallory_cooks"), displayName: "Mallory" }
    state.linkTokens.set(token, {
      account,
      expiresAt: DateTime.addDuration(now, expiresIn),
      usedAt: Option.none(),
      revokedAt: Option.none()
    })
    return { token, account, path: `/telegram/link/${token}` }
  })

const text = (response: Response) => Effect.promise(() => response.text())

describe("the Telegram link confirm page", () => {
  it.live("sends a signed-out browser to sign in and back", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const link = yield* issued(state)
      const response = yield* app.request("GET", link.path)
      assert.strictEqual(response.status, 302)
      assert.include(response.headers.get("location") ?? "", encodeURIComponent(link.path))
      assert.strictEqual(state.links.size, 0)
    })
  )

  it.live("names the Telegram account, and links it only on confirm", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const olena = yield* member(state, "Olena")
      const link = yield* issued(state)
      const shown = yield* app.request("GET", link.path, { session: olena.session })
      assert.strictEqual(shown.status, 200)
      assert.include(yield* text(shown), "@mallory_cooks (Mallory)")
      assert.strictEqual(state.links.size, 0)
      const confirmed = yield* app.request("POST", link.path, { session: olena.session, form: {} })
      assert.strictEqual(confirmed.status, 200)
      assert.strictEqual(state.links.get(link.account.userId)?.memberId, olena.id)
    })
  )

  it.live("cannot be confirmed from another origin", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const olena = yield* member(state, "Olena")
      const link = yield* issued(state)
      for (const origin of ["https://evil.example", null]) {
        const response = yield* app.request("POST", link.path, { session: olena.session, origin, form: {} })
        assert.strictEqual(response.status, 403)
      }
      assert.strictEqual(state.links.size, 0)
    })
  )

  it.live("works once: a second Member cannot take a spent link", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const olena = yield* member(state, "Olena")
      const petro = yield* member(state, "Petro")
      const link = yield* issued(state)
      yield* app.request("POST", link.path, { session: olena.session, form: {} })
      const again = yield* app.request("POST", link.path, { session: petro.session, form: {} })
      assert.strictEqual(again.status, 410)
      assert.strictEqual(state.links.get(link.account.userId)?.memberId, olena.id)
    })
  )

  it.live("refuses an expired or unknown token", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const olena = yield* member(state, "Olena")
      const expired = yield* issued(state, Duration.seconds(-1))
      const response = yield* app.request("POST", expired.path, { session: olena.session, form: {} })
      assert.strictEqual(response.status, 410)
      const unknown = `/telegram/link/${randomBytes(32).toString("base64url")}`
      assert.strictEqual((yield* app.request("GET", unknown, { session: olena.session })).status, 404)
      assert.strictEqual(state.links.size, 0)
    })
  )

  it.live("lists a Member's links and lets only them unlink", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const olena = yield* member(state, "Olena")
      const petro = yield* member(state, "Petro")
      const link = yield* issued(state)
      yield* app.request("POST", link.path, { session: olena.session, form: {} })
      const listed = yield* app.request("GET", "/api/telegram/links", { session: olena.session })
      assert.include(yield* text(listed), "mallory_cooks")
      const foreign = yield* app.request("DELETE", "/api/telegram/links/777", { session: petro.session })
      assert.strictEqual(foreign.status, 404)
      const own = yield* app.request("DELETE", "/api/telegram/links/777", { session: olena.session })
      assert.strictEqual(own.status, 204)
      assert.strictEqual(state.links.size, 0)
    })
  )
})
