import { assert, describe, it } from "@effect/vitest"
import { MemberId, WhatsNewSettings } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { randomBytes, randomUUID } from "node:crypto"
import { hashToken } from "../src/Tokens.ts"
import { addSession, emptyState, type FakeState } from "./support/Fakes.ts"
import { makeTestApp } from "./support/TestApp.ts"

const member = (state: FakeState, name: string) =>
  Effect.gen(function* () {
    const id = MemberId.make(randomUUID())
    state.members.set(id, { subject: name, displayName: name, locale: "uk", householdId: Option.none() })
    const session = randomBytes(32).toString("base64url")
    yield* addSession(state, id, hashToken(session))
    return { id, session }
  })

const setup = Effect.gen(function* () {
  const state = emptyState()
  const app = yield* makeTestApp(state)
  const olena = yield* member(state, "Olena")
  const taras = yield* member(state, "Taras")
  const read = (session: string) =>
    Effect.gen(function* () {
      const response = yield* app.request("GET", "/api/whats-new", { session })
      assert.strictEqual(response.status, 200)
      const body = yield* Effect.promise((): Promise<unknown> => response.json())
      return yield* Schema.decodeUnknownEffect(WhatsNewSettings)(body).pipe(Effect.orDie)
    })
  const change = (session: string, json: unknown) => app.request("PATCH", "/api/whats-new", { session, json })
  return { app, olena, taras, read, change }
})

describe("what's new settings", () => {
  it.live("start with telling on and nothing seen", () =>
    Effect.gen(function* () {
      const { olena, read } = yield* setup
      assert.deepStrictEqual(yield* read(olena.session), { since: { _tag: "NewMember" }, tell: true })
    })
  )

  it.live("keep a Member's mark and switch apart from every other Member's", () =>
    Effect.gen(function* () {
      const { change, olena, read, taras } = yield* setup
      assert.strictEqual((yield* change(olena.session, { seen: "pantry-tab" })).status, 204)
      assert.strictEqual((yield* change(olena.session, { tell: false })).status, 204)
      const mine = yield* read(olena.session)
      assert.strictEqual(mine.tell, false)
      assert.strictEqual(mine.since._tag === "Seen" ? mine.since.id : "", "pantry-tab")
      assert.deepStrictEqual(yield* read(taras.session), { since: { _tag: "NewMember" }, tell: true })
    })
  )

  it.live("cannot be asked for another Member: a Member id in the request changes nothing of theirs", () =>
    Effect.gen(function* () {
      const { change, olena, read, taras } = yield* setup
      yield* change(olena.session, { memberId: taras.id, tell: false })
      assert.strictEqual((yield* read(taras.session)).tell, true)
    })
  )

  it.live("are refused without a session, from another origin, and for an id that is not one", () =>
    Effect.gen(function* () {
      const { app, olena } = yield* setup
      assert.strictEqual((yield* app.request("GET", "/api/whats-new")).status, 401)
      assert.strictEqual((yield* app.request("PATCH", "/api/whats-new", { json: { tell: false } })).status, 401)
      const elsewhere = yield* app.request("PATCH", "/api/whats-new", {
        session: olena.session,
        origin: "https://elsewhere.test",
        json: { tell: false }
      })
      assert.strictEqual(elsewhere.status, 403)
      const odd = yield* app.request("PATCH", "/api/whats-new", {
        session: olena.session,
        json: { seen: "Not An Id" }
      })
      assert.strictEqual(odd.status, 400)
    })
  )
})
