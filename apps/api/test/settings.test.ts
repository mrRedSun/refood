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
