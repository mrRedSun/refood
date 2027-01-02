import { assert, describe, it } from "@effect/vitest"
import { type HouseholdId, MemberId } from "@refood/domain"
import { DateTime, Duration, Effect, Option, Schema } from "effect"
import { randomBytes, randomUUID } from "node:crypto"
import { hashToken } from "../src/Tokens.ts"
import { addSession, emptyState, type FakeState } from "./support/Fakes.ts"
import { appOrigin, cookieAttributes, makeTestApp, setCookie } from "./support/TestApp.ts"

/** A Member made directly in the fake state, with a session token for them. */
const member = (state: FakeState, name: string, locale: "en" | "uk" = "en") =>
  Effect.gen(function* () {
    const id = MemberId.make(randomUUID())
    state.members.set(id, { subject: `subject-${name}`, displayName: name, locale, householdId: Option.none() })
    const session = randomBytes(32).toString("base64url")
    yield* addSession(state, id, hashToken(session))
    return { id, session }
  })

const json = (response: Response) => Effect.promise((): Promise<unknown> => response.json())

const Created = Schema.Struct({ invite: Schema.Struct({ id: Schema.String }), url: Schema.String })
const Listed = Schema.Array(Schema.Struct({ status: Schema.String }))

/** The body of a response, parsed with a schema. */
const decoded = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, response: Response) =>
  Effect.flatMap(json(response), (body) => Schema.decodeUnknownEffect(schema)(body)).pipe(Effect.orDie)

/** A new invite of the Member's Household: its id and the path of its link. */
const createInvite = (app: Effect.Success<ReturnType<typeof makeTestApp>>, session: string) =>
  Effect.gen(function* () {
    const response = yield* app.request("POST", "/api/households/current/invites", { session })
    assert.strictEqual(response.status, 201)
    const created = yield* decoded(Created, response)
    return { id: created.invite.id, url: created.url, path: new URL(created.url).pathname }
  })
const text = (response: Response) => Effect.promise(() => response.text())

const householdOf = (state: FakeState, id: MemberId): Option.Option<HouseholdId> =>
  Option.flatMap(Option.fromNullishOr(state.members.get(id)), (value) => value.householdId)

/** A signed-in Member with a Household and an invite to it. */
const householdWithInvite = (state: FakeState, app: Effect.Success<ReturnType<typeof makeTestApp>>) =>
  Effect.gen(function* () {
    const host = yield* member(state, "Hanna")
    yield* app.request("POST", "/api/households", { session: host.session, json: { name: "Kovalenko kitchen" } })
    const { path, url } = yield* createInvite(app, host.session)
    return { host, path, url }
  })

describe("apps/api endpoints", () => {
  it.live("answers the health check with security headers", () =>
    Effect.gen(function* () {
      const app = yield* makeTestApp(emptyState())
      const response = yield* app.request("GET", "/health")
      assert.strictEqual(response.status, 200)
      assert.deepStrictEqual(yield* json(response), { status: "ok", runningTurns: 0 })
      assert.include(response.headers.get("content-security-policy") ?? "", "frame-ancestors 'none'")
      assert.strictEqual(response.headers.get("x-content-type-options"), "nosniff")
    })
  )

  it.live("refuses a write with a foreign or missing Origin, before it reaches the handler", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const olena = yield* member(state, "Olena")
      for (const origin of ["https://evil.example", null, "null", "https://refood.test.evil.example"]) {
        const response = yield* app.request("POST", "/api/households", {
          session: olena.session,
          origin,
          json: { name: "Home" }
        })
        assert.strictEqual(response.status, 403, String(origin))
      }
      assert.isTrue(Option.isNone(householdOf(state, olena.id)))
      const signOut = yield* app.request("POST", "/api/auth/sign-out", { session: olena.session, origin: null })
      assert.strictEqual(signOut.status, 403)
      assert.strictEqual(state.sessions.size, 1)
    })
  )

  it.live("keeps the invite token out of the logs, also when the origin check refuses", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const lines: string[] = []
      const app = yield* makeTestApp(state, undefined, undefined, { logLines: lines })
      const { path } = yield* householdWithInvite(state, app)
      const token = path.slice("/invite/".length)
      const petro = yield* member(state, "Petro")

      yield* app.request("GET", path, { session: petro.session })
      const refused = yield* app.request("POST", path, { session: petro.session, origin: "null" })
      assert.strictEqual(refused.status, 403)

      const logged = lines.join("\n")
      assert.include(logged, "/invite/REDACTED")
      assert.include(logged, "Refused a request from another origin")
      assert.notInclude(logged, token)
    })
  )

  it.live("needs a session for the Member's endpoints", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      for (const session of [undefined, "a".repeat(43), "not-a-token"]) {
        const response = yield* app.request("GET", "/api/auth/me", session === undefined ? {} : { session })
        assert.strictEqual(response.status, 401)
        assert.deepStrictEqual(yield* json(response), { _tag: "SignInRequired" })
      }
      const taras = yield* member(state, "Taras", "uk")
      const me = yield* app.request("GET", "/api/auth/me", { session: taras.session })
      assert.deepStrictEqual(yield* json(me), { id: taras.id, displayName: "Taras", locale: "uk", householdId: null })
    })
  )

  it.live("signs out: the session ends and its cookie is cleared", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const olena = yield* member(state, "Olena")
      const response = yield* app.request("POST", "/api/auth/sign-out", { session: olena.session })
      assert.strictEqual(response.status, 204)
      assert.strictEqual(setCookie(response, "__Host-refood_session"), "")
      assert.include(cookieAttributes(response, "__Host-refood_session"), "max-age=0")
      assert.strictEqual((yield* app.request("GET", "/api/auth/me", { session: olena.session })).status, 401)
    })
  )

  it.live("creates one Household per Member and shows it without body data", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const maria = yield* member(state, "Maria")
      const missing = yield* app.request("GET", "/api/households/current", { session: maria.session })
      assert.strictEqual(missing.status, 409)
      assert.deepStrictEqual(yield* json(missing), { _tag: "HouseholdRequired" })

      const created = yield* app.request("POST", "/api/households", {
        session: maria.session,
        json: { name: "  Home  " }
      })
      assert.strictEqual(created.status, 201)
      const view = yield* app.request("GET", "/api/households/current", { session: maria.session })
      const body = yield* text(view)
      assert.include(body, '"name":"Home"')
      assert.notInclude(body, "weightKg")
      assert.notInclude(body, "body")

      const again = yield* app.request("POST", "/api/households", { session: maria.session, json: { name: "Dacha" } })
      assert.strictEqual(again.status, 409)
      assert.deepStrictEqual(yield* json(again), { _tag: "AlreadyInHousehold" })
      const empty = yield* app.request("POST", "/api/households", { session: maria.session, json: { name: "   " } })
      assert.strictEqual(empty.status, 400)
    })
  )

  it.live("joins an invitee only after Confirm on a page that names the Household and who invited", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const { host, path, url } = yield* householdWithInvite(state, app)
      assert.isTrue(url.startsWith(`${appOrigin}/invite/`))

      const signedOut = yield* app.request("GET", path)
      assert.strictEqual(signedOut.status, 302)
      assert.strictEqual(
        signedOut.headers.get("location"),
        `/auth/sign-in?${new URLSearchParams({ returnTo: path }).toString()}`
      )

      const petro = yield* member(state, "Petro", "uk")
      const confirm = yield* app.request("GET", path, { session: petro.session })
      assert.strictEqual(confirm.status, 200)
      assert.include(confirm.headers.get("content-security-policy") ?? "", "frame-ancestors 'none'")
      assert.strictEqual(confirm.headers.get("referrer-policy"), "same-origin")
      const page = yield* text(confirm)
      assert.include(page, "Kovalenko kitchen")
      assert.include(page, "Hanna")
      assert.include(page, '<form method="post">')
      assert.include(page, 'lang="uk"')
      assert.notInclude(page, "<script")
      assert.isTrue(Option.isNone(householdOf(state, petro.id)), "opening the page does not join")

      const crossSite = yield* app.request("POST", path, { session: petro.session, origin: "https://evil.example" })
      assert.strictEqual(crossSite.status, 403)
      assert.isTrue(Option.isNone(householdOf(state, petro.id)))

      const joined = yield* app.request("POST", path, { session: petro.session, form: {} })
      assert.strictEqual(joined.status, 303)
      assert.strictEqual(joined.headers.get("location"), "/")
      assert.deepStrictEqual(householdOf(state, petro.id), householdOf(state, host.id))
    })
  )

  it.live("removes a Member, or lets one leave, ending their session and clearing a leaver's cookie", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const { host, path } = yield* householdWithInvite(state, app)
      const petro = yield* member(state, "Petro")
      yield* app.request("POST", path, { session: petro.session, form: {} })
      const stranger = yield* member(state, "Stranger")
      yield* app.request("POST", "/api/households", { session: stranger.session, json: { name: "Elsewhere" } })
      const members = (path: string) => `/api/households/current/members/${path}`

      const elsewhere = yield* app.request("DELETE", members(host.id), { session: stranger.session })
      assert.strictEqual(elsewhere.status, 404)
      const crossSite = yield* app.request("DELETE", members(petro.id), {
        session: host.session,
        origin: "https://evil.example"
      })
      assert.strictEqual(crossSite.status, 403)

      const removed = yield* app.request("DELETE", members(petro.id), { session: host.session })
      assert.strictEqual(removed.status, 204)
      assert.isUndefined(setCookie(removed, "__Host-refood_session"))
      assert.strictEqual((yield* app.request("GET", "/api/auth/me", { session: petro.session })).status, 401)
      assert.strictEqual((yield* app.request("DELETE", members(petro.id), { session: host.session })).status, 404)

      const left = yield* app.request("DELETE", members(host.id), { session: host.session })
      assert.strictEqual(left.status, 204)
      assert.include(cookieAttributes(left, "__Host-refood_session"), "max-age=0")
      assert.strictEqual((yield* app.request("GET", "/api/auth/me", { session: host.session })).status, 401)
    })
  )

  it.live("refuses an invite used twice, expired or revoked", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const { host, path } = yield* householdWithInvite(state, app)
      const first = yield* member(state, "Andrii")
      const second = yield* member(state, "Bohdan")
      assert.strictEqual((yield* app.request("POST", path, { session: first.session, form: {} })).status, 303)
      const reused = yield* app.request("POST", path, { session: second.session, form: {} })
      assert.strictEqual(reused.status, 410)
      assert.include(yield* text(reused), "already used")
      assert.strictEqual((yield* app.request("GET", path, { session: second.session })).status, 410)
      assert.isTrue(Option.isNone(householdOf(state, second.id)))

      const expiring = yield* createInvite(app, host.session)
      for (const [hash, invite] of state.invites) {
        if (Option.isNone(invite.usedAt)) {
          const past = DateTime.subtractDuration(yield* DateTime.now, Duration.minutes(1))
          state.invites.set(hash, { ...invite, expiresAt: past })
        }
      }
      const expired = yield* app.request("POST", expiring.path, { session: second.session, form: {} })
      assert.strictEqual(expired.status, 410)
      assert.include(yield* text(expired), "expired")

      const revocable = yield* createInvite(app, host.session)
      const revoke = yield* app.request("DELETE", `/api/households/current/invites/${revocable.id}`, {
        session: host.session
      })
      assert.strictEqual(revoke.status, 204)
      const revoked = yield* app.request("POST", revocable.path, { session: second.session, form: {} })
      assert.strictEqual(revoked.status, 410)
      assert.include(yield* text(revoked), "withdrawn")

      const listed = yield* decoded(
        Listed,
        yield* app.request("GET", "/api/households/current/invites", { session: host.session })
      )
      assert.deepStrictEqual(listed.map((value) => value.status).sort(), ["Expired", "Revoked", "Used"])
      assert.isTrue(Option.isNone(householdOf(state, second.id)))
    })
  )

  it.live("refuses a malformed or unknown invite token without looking further", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const olena = yield* member(state, "Olena")
      for (const path of ["/invite/short", `/invite/${"z".repeat(43)}`]) {
        const response = yield* app.request("GET", path, { session: olena.session })
        assert.strictEqual(response.status, 404)
        assert.include(response.headers.get("content-security-policy") ?? "", "frame-ancestors 'none'")
      }
    })
  )

  it.live("tells a Member already in a Household that they cannot join another", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const { path } = yield* householdWithInvite(state, app)
      const other = yield* member(state, "Iryna")
      yield* app.request("POST", "/api/households", { session: other.session, json: { name: "Own place" } })
      assert.strictEqual((yield* app.request("GET", path, { session: other.session })).status, 409)
      const posted = yield* app.request("POST", path, { session: other.session, form: {} })
      assert.strictEqual(posted.status, 409)
      assert.include(yield* text(posted), "already belong")
    })
  )

  it.live("keeps every Household endpoint to the caller's own Household", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const { host } = yield* householdWithInvite(state, app)
      const [invite] = [...state.invites.values()]
      const stranger = yield* member(state, "Mykola")
      yield* app.request("POST", "/api/households", { session: stranger.session, json: { name: "Elsewhere" } })

      const current = yield* text(yield* app.request("GET", "/api/households/current", { session: stranger.session }))
      assert.notInclude(current, "Kovalenko kitchen")
      assert.notInclude(current, host.id)
      const list = yield* json(
        yield* app.request("GET", "/api/households/current/invites", { session: stranger.session })
      )
      assert.deepStrictEqual(list, [])
      const revoke = yield* app.request("DELETE", `/api/households/current/invites/${invite?.id ?? ""}`, {
        session: stranger.session
      })
      assert.strictEqual(revoke.status, 404)
      const after = [...state.invites.values()][0]
      assert.isTrue(after !== undefined && Option.isNone(after.revokedAt))

      const lone = yield* member(state, "Lone")
      for (const [method, path] of [
        ["GET", "/api/households/current"],
        ["GET", "/api/households/current/invites"],
        ["POST", "/api/households/current/invites"],
        ["DELETE", `/api/households/current/invites/${invite?.id ?? ""}`]
      ] as const) {
        assert.strictEqual((yield* app.request(method, path, { session: lone.session })).status, 409, path)
      }
    })
  )

  it.live("escapes Household and Member names on the confirm page", () =>
    Effect.gen(function* () {
      const state = emptyState()
      const app = yield* makeTestApp(state)
      const host = yield* member(state, "<b>Host</b>")
      yield* app.request("POST", "/api/households", {
        session: host.session,
        json: { name: `<script>alert("x")</script>` }
      })
      const created = yield* createInvite(app, host.session)
      const guest = yield* member(state, "Guest")
      const page = yield* text(yield* app.request("GET", created.path, { session: guest.session }))
      assert.notInclude(page, "<script>")
      assert.include(page, "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;")
      assert.include(page, "&lt;b&gt;Host&lt;/b&gt;")
    })
  )
})
