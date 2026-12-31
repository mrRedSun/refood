import { assert, describe, it } from "@effect/vitest"
import { SilpoConnectionId } from "@refood/domain"
import { Effect, Option, Redacted } from "effect"
import { parseTokenKeys } from "../src/Settings.ts"
import { decryptTokens, encryptTokens, type SilpoTokens } from "../src/Tokens.ts"
import { KEYS, MYKOLA, OKSANA, OLD_KEYS, settingsFor } from "./support/Fakes.ts"

const tokens: SilpoTokens = {
  issuer: "https://auth.silpo.example",
  clientId: "client-refood-1",
  accessToken: Redacted.make("access-invented"),
  refreshToken: Option.some(Redacted.make("refresh-invented")),
  expiresAt: 1_800_000,
  scope: Option.some("cart")
}

const binding = {
  connectionId: SilpoConnectionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2c01"),
  householdId: OKSANA.householdId
}

describe("token encryption", () => {
  it.effect("round-trips, and the ciphertext holds no token in the clear", () =>
    Effect.gen(function* () {
      const settings = yield* settingsFor(KEYS)
      const encrypted = encryptTokens(settings, tokens, binding)
      assert.strictEqual(encrypted.keyId, "k2")
      assert.notInclude(Buffer.from(encrypted.ciphertext, "base64url").toString("latin1"), "access-invented")
      const decrypted = yield* decryptTokens(settings, encrypted, binding)
      assert.strictEqual(Redacted.value(decrypted.accessToken), "access-invented")
      assert.strictEqual(Option.map(decrypted.refreshToken, Redacted.value).pipe(Option.getOrNull), "refresh-invented")
      assert.strictEqual(decrypted.expiresAt, 1_800_000)
    })
  )

  it.effect("fails with another Household's associated data", () =>
    Effect.gen(function* () {
      const settings = yield* settingsFor(KEYS)
      const encrypted = encryptTokens(settings, tokens, binding)
      const error = yield* Effect.flip(
        decryptTokens(settings, encrypted, { ...binding, householdId: MYKOLA.householdId })
      )
      assert.strictEqual(error.reason, "Corrupt")
    })
  )

  it.effect("fails with another connection's associated data", () =>
    Effect.gen(function* () {
      const settings = yield* settingsFor(KEYS)
      const encrypted = encryptTokens(settings, tokens, binding)
      const other = SilpoConnectionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2c02")
      const error = yield* Effect.flip(decryptTokens(settings, encrypted, { ...binding, connectionId: other }))
      assert.strictEqual(error.reason, "Corrupt")
    })
  )

  it.effect("fails when the ciphertext was changed", () =>
    Effect.gen(function* () {
      const settings = yield* settingsFor(KEYS)
      const encrypted = encryptTokens(settings, tokens, binding)
      const raw = Buffer.from(encrypted.ciphertext, "base64url")
      raw[20] = (raw[20] ?? 0) ^ 1
      const error = yield* Effect.flip(
        decryptTokens(settings, { ...encrypted, ciphertext: raw.toString("base64url") }, binding)
      )
      assert.strictEqual(error.reason, "Corrupt")
    })
  )

  it.effect("decrypts rows from an older key while the newer one encrypts, and refuses an unknown key", () =>
    Effect.gen(function* () {
      const old = encryptTokens(yield* settingsFor(OLD_KEYS), tokens, binding)
      assert.strictEqual(old.keyId, "k1")
      const decrypted = yield* decryptTokens(yield* settingsFor(KEYS), old, binding)
      assert.strictEqual(Redacted.value(decrypted.accessToken), "access-invented")
      const unknown = yield* Effect.flip(decryptTokens(yield* settingsFor(OLD_KEYS), { ...old, keyId: "k9" }, binding))
      assert.strictEqual(unknown.reason, "UnknownKey")
    })
  )
})

describe("SILPO_TOKEN_KEYS", () => {
  it.effect("refuses short keys, repeated ids and empty values without echoing them", () =>
    Effect.gen(function* () {
      const short = yield* Effect.flip(parseTokenKeys(Redacted.make(`k1:${Buffer.alloc(16).toString("base64")}`)))
      assert.include(short.message, "32 bytes")
      const twice = yield* Effect.flip(parseTokenKeys(Redacted.make(`${OLD_KEYS},${OLD_KEYS}`)))
      assert.include(twice.message, "repeats")
      const malformed = yield* Effect.flip(parseTokenKeys(Redacted.make("not-a-key")))
      assert.notInclude(malformed.message, "not-a-key")
    })
  )
})
