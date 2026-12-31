import { assert, describe, layer } from "@effect/vitest"
import { SilpoConnectView, SilpoStatusView } from "@refood/domain"
import { Effect, Option } from "effect"
import { makeSilpoServer, silpoMcpUrl } from "../support/FakeSilpoServer.ts"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { appOrigin } from "./support/E2eApp.ts"
import { E2e, inHousehold, joining, person, Tagged } from "./support/World.ts"

const silpo = makeSilpoServer()
const metadataUrl = `${appOrigin}/oauth/silpo-client.json`

const config = {
  SILPO_TOKEN_KEYS: `test:${Buffer.alloc(32, 7).toString("base64")}`,
  SILPO_REDIRECT_URI: `${appOrigin}/silpo/callback`,
  SILPO_CLIENT_METADATA_URL: metadataUrl,
  SILPO_MCP_URL: silpoMcpUrl
}

const connect = (browser: Browser, returnTo?: string) =>
  Effect.gen(function* () {
    const answer = yield* browser.request("POST", "/api/silpo/connect", {
      json: returnTo === undefined ? {} : { returnTo }
    })
    assert.strictEqual(answer.status, 200, answer.text)
    return (yield* json(SilpoConnectView, answer)).authorizationUrl
  })

const statusOf = (browser: Browser) =>
  Effect.flatMap(browser.request("GET", "/api/silpo/status"), (page) => json(SilpoStatusView, page))

/** Where the callback sends the browser. */
const landing = (browser: Browser, callback: string) =>
  Effect.map(browser.request("GET", callback), (page) => {
    assert.strictEqual(page.status, 303)
    assert.strictEqual(page.headers.get("cache-control"), "no-store")
    return page.headers.get("location")
  })

const share = (browser: Browser, shared: boolean) => browser.request("PUT", "/api/silpo/sharing", { json: { shared } })

describe.skipIf(!hasTestDatabase)("connecting Silpo end to end", () => {
  layer(E2e.layerWith({ config, silpoHttp: silpo.http }), { timeout: "30 seconds", excludeTestServices: true })(
    (it) => {
      it.effect("connects through OAuth, shares with the Household, and disconnects", () =>
        Effect.gen(function* () {
          const { browser: olena } = yield* inHousehold(person("Olena"), "Kovals")
          const taras = yield* joining(olena, person("Taras"))
          assert.deepStrictEqual(yield* statusOf(olena), {
            configured: true,
            own: Option.none(),
            householdShared: Option.none()
          })

          const authorizationUrl = yield* connect(olena, "/plan?week=2026-12-28")
          const params = new URL(authorizationUrl).searchParams
          assert.strictEqual(params.get("code_challenge_method"), "S256")
          assert.strictEqual(params.get("client_id"), metadataUrl)
          assert.isNull(params.get("code_verifier"))
          const callback = silpo.authorize(authorizationUrl)
          assert.strictEqual(yield* landing(olena, callback), "/plan?week=2026-12-28&silpo=connected")
          // The same callback works once.
          assert.strictEqual(yield* landing(olena, callback), "/profile?silpo=expired")

          const own = Option.getOrThrow((yield* statusOf(olena)).own)
          assert.isFalse(own.sharedWithHousehold)
          assert.isTrue(Option.isNone((yield* statusOf(taras)).householdShared))

          assert.strictEqual((yield* json(Tagged, yield* share(taras, true)))._tag, "SilpoOwnNotConnected")
          assert.strictEqual((yield* share(olena, true)).status, 200)
          assert.strictEqual(Option.getOrThrow((yield* statusOf(taras)).householdShared).id, own.id)
          const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
          assert.isTrue(Option.isNone((yield* statusOf(stranger)).householdShared))

          // A Household has one shared cart at a time.
          yield* landing(taras, silpo.authorize(yield* connect(taras)))
          assert.strictEqual((yield* json(Tagged, yield* share(taras, true)))._tag, "SilpoSharedConflict")

          assert.strictEqual((yield* olena.request("DELETE", "/api/silpo/connection")).status, 204)
          assert.isTrue(Option.isNone((yield* statusOf(olena)).own))
          assert.strictEqual(silpo.revoked.length, 1)
          assert.strictEqual((yield* olena.request("DELETE", "/api/silpo/connection")).status, 204)
        })
      )

      it.effect("finishes only in the session that started it, with the issuer it asked", () =>
        Effect.gen(function* () {
          const app = yield* E2e
          const { browser: olena } = yield* inHousehold(person("Olena"), "Kovals")
          const taras = yield* joining(olena, person("Taras"))
          const callback = silpo.authorize(yield* connect(olena))
          // Another Member, a signed-out browser and a forged state all find nothing to finish.
          assert.strictEqual(yield* landing(taras, callback), "/profile?silpo=expired")
          assert.strictEqual(yield* landing(app.browser(), callback), "/profile?silpo=expired")
          const forged = new URL(callback)
          forged.searchParams.set("state", "forged")
          assert.strictEqual(yield* landing(olena, forged.href), "/profile?silpo=expired")
          assert.isTrue(Option.isNone((yield* statusOf(taras)).own))
          // None of that used the attempt up.
          assert.strictEqual(yield* landing(olena, callback), "/profile?silpo=connected")

          const mixedUp = silpo.authorize(yield* connect(olena), { iss: "https://evil.example" })
          assert.strictEqual(yield* landing(olena, mixedUp), "/profile?silpo=failed")
          const denied = silpo.authorize(yield* connect(olena), { deny: true })
          assert.strictEqual(yield* landing(olena, denied), "/profile?silpo=declined")
        })
      )

      it.effect("returns only to a path of this app", () =>
        Effect.gen(function* () {
          const { browser } = yield* inHousehold(person("Olena"), "Kovals")
          for (const returnTo of [
            "//evil.example",
            "/\\evil.example",
            "https://evil.example",
            "/a\nb",
            "/..//evil.example"
          ]) {
            const callback = silpo.authorize(yield* connect(browser, returnTo), { deny: true })
            assert.strictEqual(yield* landing(browser, callback), "/profile?silpo=declined", returnTo)
          }
        })
      )

      it.effect("serves its client metadata document to Silpo", () =>
        Effect.gen(function* () {
          const page = yield* (yield* E2e).browser().request("GET", metadataUrl)
          assert.strictEqual(page.status, 200)
          assert.deepStrictEqual(JSON.parse(page.text), {
            client_id: metadataUrl,
            client_uri: appOrigin,
            client_name: "refood",
            application_type: "web",
            redirect_uris: [config.SILPO_REDIRECT_URI],
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            token_endpoint_auth_method: "none"
          })
        })
      )
    }
  )

  layer(E2e.layer, { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("says it is off when it is not configured", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        assert.isFalse((yield* statusOf(browser)).configured)
        const answer = yield* browser.request("POST", "/api/silpo/connect", { json: {} })
        assert.strictEqual(answer.status, 503)
        assert.strictEqual((yield* json(Tagged, answer))._tag, "SilpoNotConfigured")
      })
    )
  })
})
