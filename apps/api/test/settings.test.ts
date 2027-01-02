import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, Option } from "effect"
import { ApiSettings } from "../src/Settings.ts"

const required = {
  PUBLIC_URL: "https://refood.example.org",
  OIDC_ISSUER_URL: "https://auth.example.org",
  OIDC_CLIENT_ID: "refood",
  OIDC_CLIENT_SECRET: "placeholder"
}

const parse = (env: Readonly<Record<string, string>>) =>
  ApiSettings.config.parse(ConfigProvider.fromEnv({ env: { ...required, ...env } }))

describe("media settings", () => {
  it.effect("default to /data/media, 10 MiB and no TheMealDB key", () =>
    Effect.gen(function* () {
      const { media } = yield* parse({})
      assert.strictEqual(media.root, "/data/media")
      assert.strictEqual(media.maxImageBytes, 10 * 1024 * 1024)
      assert.strictEqual(media.userAgent, "refood-photo-finder/1.0")
      assert.isTrue(Option.isNone(media.theMealDbKey))
      assert.isTrue(Option.isNone(media.openverse))
      assert.isTrue(Option.isNone(media.pixabayKey))
    })
  )

  it.effect("take a Pixabay key, kept redacted", () =>
    Effect.gen(function* () {
      const { media } = yield* parse({ PIXABAY_API_KEY: "invented-pixabay-key" })
      assert.isTrue(Option.isSome(media.pixabayKey))
      assert.notInclude(JSON.stringify(media.pixabayKey), "invented-pixabay-key")
    })
  )

  it.effect("take an Openverse client's id and secret together, kept redacted", () =>
    Effect.gen(function* () {
      const { media } = yield* parse({
        OPENVERSE_CLIENT_ID: "invented-client-id",
        OPENVERSE_CLIENT_SECRET: "invented-client-secret"
      })
      assert.isTrue(Option.isSome(media.openverse))
      assert.notInclude(JSON.stringify(media.openverse), "invented-client")
      for (const [env, missing] of [
        [{ OPENVERSE_CLIENT_ID: "invented-client-id" }, "OPENVERSE_CLIENT_SECRET"],
        [{ OPENVERSE_CLIENT_SECRET: "invented-client-secret" }, "OPENVERSE_CLIENT_ID"]
      ] as const) {
        const error = yield* Effect.flip(parse(env))
        assert.include(error.message, missing)
        assert.notInclude(error.message, "invented-client")
      }
    })
  )

  it.effect("refuse a relative root and a limit out of range", () =>
    Effect.gen(function* () {
      for (const env of [
        { REFOOD_MEDIA_DIR: "media" },
        { MEDIA_MAX_IMAGE_BYTES: "0" },
        { MEDIA_MAX_IMAGE_BYTES: "1000000000" }
      ]) {
        const exit = yield* Effect.exit(parse(env))
        assert.strictEqual(exit._tag, "Failure", JSON.stringify(env))
      }
    })
  )
})

describe("legal settings", () => {
  it.effect("default to refood host and no contact email", () =>
    Effect.gen(function* () {
      const { legal } = yield* parse({})
      assert.strictEqual(legal.operatorName, "refood host")
      assert.isTrue(Option.isNone(legal.contactEmail))
    })
  )

  it.effect("read operator name and contact email when configured", () =>
    Effect.gen(function* () {
      const { legal } = yield* parse({
        REFOOD_OPERATOR_NAME: "Home Kitchen",
        REFOOD_CONTACT_EMAIL: "host@example.org"
      })
      assert.strictEqual(legal.operatorName, "Home Kitchen")
      assert.deepStrictEqual(legal.contactEmail, Option.some("host@example.org"))
    })
  )
})

describe("the notification key", () => {
  it.effect("is none when unset or left empty, and redacted when set", () =>
    Effect.gen(function* () {
      assert.isTrue(Option.isNone((yield* parse({})).pushPrivateKey))
      assert.isTrue(Option.isNone((yield* parse({ REFOOD_PUSH_PRIVATE_KEY: "" })).pushPrivateKey))
      const { pushPrivateKey } = yield* parse({ REFOOD_PUSH_PRIVATE_KEY: "invented-push-key" })
      assert.isTrue(Option.isSome(pushPrivateKey))
      assert.notInclude(JSON.stringify(pushPrivateKey), "invented-push-key")
    })
  )
})
