import { assert, describe, it } from "@effect/vitest"
import { HouseholdId, SilpoConnectionId } from "@refood/domain"
import { ConfigProvider, DateTime, Effect, Redacted } from "effect"
import { randomBytes } from "node:crypto"
import { type SilpoTokens, TokenCipher } from "../src/index.ts"

const binding = {
  connectionId: SilpoConnectionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d4a01"),
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d4a02")
}
const tokens: SilpoTokens = {
  accessToken: Redacted.make("access-invented"),
  refreshToken: Redacted.make("refresh-invented"),
  expiresAt: DateTime.makeUnsafe("2026-12-31T12:00:00.000Z"),
  scope: "silpo:cart"
}
const key = () => Redacted.make(new Uint8Array(randomBytes(32)))
const oldKey = key()
const newKey = key()
const cipher = TokenCipher.make({
  currentKeyId: "k2",
  keys: new Map([
    ["k1", oldKey],
    ["k2", newKey]
  ])
})
const previous = TokenCipher.make({ currentKeyId: "k1", keys: new Map([["k1", oldKey]]) })

describe("TokenCipher", () => {
  it.effect("round-trips tokens and never stores them in the clear", () =>
    Effect.gen(function* () {
      const stored = yield* cipher.encrypt(tokens, binding)
      assert.strictEqual(stored.keyId, "k2")
      assert.notInclude(Buffer.from(stored.ciphertext, "base64url").toString("latin1"), "refresh-invented")
      const back = yield* cipher.decrypt(stored, binding)
      assert.strictEqual(Redacted.value(back.refreshToken), "refresh-invented")
      assert.isTrue(DateTime.Equivalence(back.expiresAt, tokens.expiresAt))
    })
  )

  it.effect("does not decrypt for another Household or another connection", () =>
    Effect.gen(function* () {
      const stored = yield* cipher.encrypt(tokens, binding)
      const otherHousehold = yield* Effect.flip(
        cipher.decrypt(stored, { ...binding, householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d4a03") })
      )
      const otherConnection = yield* Effect.flip(
        cipher.decrypt(stored, {
          ...binding,
          connectionId: SilpoConnectionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d4a04")
        })
      )
      assert.strictEqual(otherHousehold.reason, "tampered")
      assert.strictEqual(otherConnection.reason, "tampered")
    })
  )

  it.effect("refuses an altered ciphertext and an unknown key", () =>
    Effect.gen(function* () {
      const stored = yield* cipher.encrypt(tokens, binding)
      const bytes = Buffer.from(stored.ciphertext, "base64url")
      bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1
      const altered = yield* Effect.flip(
        cipher.decrypt({ ...stored, ciphertext: bytes.toString("base64url") }, binding)
      )
      assert.strictEqual(altered.reason, "tampered")
      const unknown = yield* Effect.flip(cipher.decrypt({ ...stored, keyId: "k9" }, binding))
      assert.strictEqual(unknown.reason, "unknownKey")
      const short = yield* Effect.flip(cipher.decrypt({ ...stored, ciphertext: "AQ" }, binding))
      assert.strictEqual(short.reason, "tampered")
    })
  )

  it.effect("opens rows from an older key and marks them for rotation", () =>
    Effect.gen(function* () {
      const old = yield* previous.encrypt(tokens, binding)
      assert.isTrue(cipher.needsRotation(old))
      const back = yield* cipher.decrypt(old, binding)
      assert.strictEqual(Redacted.value(back.accessToken), "access-invented")
      assert.isFalse(cipher.needsRotation(yield* cipher.encrypt(back, binding)))
    })
  )

  it("refuses keys that are not 32 bytes, or a current key that is not listed", () => {
    assert.throws(() =>
      TokenCipher.make({ currentKeyId: "k1", keys: new Map([["k1", Redacted.make(new Uint8Array(16))]]) })
    )
    assert.throws(() => TokenCipher.make({ currentKeyId: "k3", keys: new Map([["k1", oldKey]]) }))
  })

  it.effect("reads its keys from Config", () =>
    Effect.gen(function* () {
      const encoded = Buffer.from(Redacted.value(newKey)).toString("base64")
      const fromConfig = yield* Effect.gen(function* () {
        return yield* TokenCipher
      }).pipe(
        Effect.provide(TokenCipher.layer),
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ SILPO_TOKEN_KEYS: `k2:${encoded}`, SILPO_TOKEN_KEY_ID: "k2" })
          )
        )
      )
      const stored = yield* cipher.encrypt(tokens, binding)
      const back = yield* fromConfig.decrypt(stored, binding)
      assert.strictEqual(back.scope, "silpo:cart")
    })
  )
})
