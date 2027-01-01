import { assert, describe, it } from "@effect/vitest"
import { SilpoAuthAttemptRepository } from "@refood/db"
import { HouseholdId, MemberId, SilpoConnectionStore, SilpoStoreUnavailable } from "@refood/domain"
import { SilpoClient, SilpoSettings, SilpoUnavailable } from "@refood/silpo"
import { ConfigProvider, Effect, Exit, Layer, Logger, Option, References } from "effect"
import { ApiSettings } from "../src/Settings.ts"
import { returnLocation, SilpoAccounts } from "../src/SilpoAccounts.ts"

const origin = "https://refood.example.org"

const apiEnv = {
  PUBLIC_URL: origin,
  OIDC_ISSUER_URL: "https://auth.example.org",
  OIDC_CLIENT_ID: "refood",
  OIDC_CLIENT_SECRET: "placeholder"
}

/** The accounts service as these Silpo settings build it, over a client and stores nothing here calls. */
const accountsWith = (
  env: Readonly<Record<string, string>>,
  client = Layer.mock(SilpoClient, {}),
  connections = Layer.mock(SilpoConnectionStore, {})
) => {
  const config = ConfigProvider.layer(
    ConfigProvider.fromEnv({
      env: { ...apiEnv, SILPO_TOKEN_KEYS: `test:${Buffer.alloc(32, 7).toString("base64")}`, ...env }
    })
  )
  return SilpoAccounts.pipe(
    Effect.provide(
      SilpoAccounts.layer.pipe(
        Layer.provide([
          Layer.effect(ApiSettings, ApiSettings.config),
          SilpoSettings.layerConfig,
          client,
          connections,
          Layer.mock(SilpoAuthAttemptRepository, {})
        ]),
        Layer.provide(config)
      )
    )
  )
}

const callback = { SILPO_REDIRECT_URI: `${origin}/silpo/callback` }

describe("where a Member lands after Silpo", () => {
  it("keeps the page they came from, with its query and place", () => {
    assert.strictEqual(returnLocation("/profile", "connected"), "/profile?silpo=connected")
    assert.strictEqual(returnLocation("/plan?week=1#cart", "declined"), "/plan?week=1&silpo=declined#cart")
    assert.strictEqual(returnLocation("/plan?silpo=failed", "connected"), "/plan?silpo=connected")
  })

  it("never names another origin", () => {
    for (const path of ["/..//evil.example", "/.//evil.example", "/a/../..//evil.example", "//evil.example"]) {
      const target = new URL(returnLocation(path, "connected"), origin)
      assert.strictEqual(target.origin, origin, path)
    }
  })
})

describe("Silpo settings of the api", () => {
  it.effect("serve the client metadata document only when it is on this origin", () =>
    Effect.gen(function* () {
      const own = yield* accountsWith({ ...callback, SILPO_CLIENT_METADATA_URL: `${origin}/oauth/silpo-client.json` })
      const document = Option.getOrThrow(own.clientDocument)
      assert.strictEqual(document.path, "/oauth/silpo-client.json")
      assert.strictEqual(document.body["client_id"], `${origin}/oauth/silpo-client.json`)

      const elsewhere = yield* accountsWith({
        ...callback,
        SILPO_CLIENT_METADATA_URL: "https://static.example.org/client.json"
      })
      assert.isTrue(Option.isNone(elsewhere.clientDocument))
      assert.isTrue(Option.isNone((yield* accountsWith(callback)).clientDocument))
    })
  )

  it.effect("stop the api when an address is not one it serves", () =>
    Effect.gen(function* () {
      for (const env of [
        {},
        { SILPO_REDIRECT_URI: `${origin}/callback` },
        { SILPO_REDIRECT_URI: "https://other.example.org/silpo/callback" },
        { ...callback, SILPO_CLIENT_METADATA_URL: `${origin}/client.json` },
        { ...callback, SILPO_CLIENT_METADATA_URL: `${origin}/oauth/authorize` },
        { ...callback, SILPO_CLIENT_METADATA_URL: `${origin}/oauth/client.json?v=1` }
      ]) {
        assert.isTrue(Exit.isFailure(yield* Effect.exit(accountsWith(env))), JSON.stringify(env))
      }
    })
  )
})

describe("a Silpo request that fails", () => {
  const actor = {
    memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a01"),
    householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b01")
  }
  const refused = Effect.fail(new SilpoUnavailable({ reason: "Metadata", status: 403 }))
  const storeDown = Effect.fail(new SilpoStoreUnavailable({ cause: "invented" }))

  it.effect("logs one warning with the reason and the HTTP status", () =>
    Effect.gen(function* () {
      const logged: unknown[] = []
      const capture = Logger.layer([
        Logger.make(({ fiber, logLevel, message }) => {
          logged.push({ logLevel, message, ...fiber.getRef(References.CurrentLogAnnotations) })
        })
      ])
      const accounts = yield* accountsWith(
        callback,
        Layer.mock(SilpoClient, {
          startAuthorization: () => refused,
          setShared: () => refused,
          disconnect: () => refused
        }),
        Layer.mock(SilpoConnectionStore, { forMember: () => storeDown, sharedFor: () => storeDown })
      )
      yield* Effect.all([
        Effect.flip(accounts.connect(actor, "session", Option.none())),
        Effect.flip(accounts.setShared(actor, true)),
        Effect.flip(accounts.disconnect(actor)),
        Effect.flip(accounts.status(actor))
      ]).pipe(Effect.provide(capture))

      const warning = { logLevel: "Warn", message: ["Silpo request failed"] }
      assert.deepStrictEqual(logged, [
        { ...warning, operation: "connect", reason: "Metadata", status: 403 },
        { ...warning, operation: "setShared", reason: "Metadata", status: 403 },
        { ...warning, operation: "disconnect", reason: "Metadata", status: 403 },
        { ...warning, operation: "status", reason: "Store" }
      ])
    })
  )
})
