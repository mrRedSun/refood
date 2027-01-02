import { assert, describe, it } from "@effect/vitest"
import { Effect, Redacted } from "effect"
import { jwtVerify } from "jose"
import { createECDH, createPublicKey } from "node:crypto"
import { authorization, encryptWith, serverKeys } from "../../src/push/Encryption.ts"
import { newPushKey } from "../support/FakePush.ts"

describe("push encryption", () => {
  it("gives the message of RFC 8291, appendix A", () => {
    const pair = createECDH("prime256v1")
    pair.setPrivateKey(Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"))
    const body = encryptWith(
      { pair, salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url") },
      {
        p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        auth: "BTBZMqHH6r4Tts7J_aSIgg"
      },
      "When I grow up, I want to be a watermelon"
    )
    assert.strictEqual(
      Buffer.from(body).toString("base64url"),
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
    )
  })

  it.effect("signs for one push service, for half a day, with the key the browser subscribed to", () =>
    Effect.gen(function* () {
      const keys = yield* serverKeys(Redacted.make(newPushKey()))
      const header = yield* Effect.promise(() =>
        authorization(keys, {
          endpoint: "https://web.push.apple.com/secret-part",
          contact: "https://refood.test",
          nowSeconds: 1_800_000_000
        })
      )
      const [, token = "", key = ""] = /^vapid t=([^,]+), k=(.+)$/u.exec(header) ?? []
      assert.strictEqual(key, keys.publicKey)
      const point = Buffer.from(key, "base64url")
      const publicKey = createPublicKey({
        format: "jwk",
        key: {
          kty: "EC",
          crv: "P-256",
          x: point.subarray(1, 33).toString("base64url"),
          y: point.subarray(33).toString("base64url")
        }
      })
      const { payload, protectedHeader } = yield* Effect.promise(() =>
        jwtVerify(token, publicKey, { currentDate: new Date(1_800_000_000_000) })
      )
      assert.strictEqual(protectedHeader.alg, "ES256")
      assert.deepStrictEqual(payload, {
        aud: "https://web.push.apple.com",
        exp: 1_800_043_200,
        sub: "https://refood.test"
      })
    })
  )

  it.effect("refuses what is not a private key, without repeating it", () =>
    Effect.gen(function* () {
      for (const wrong of ["short", "A".repeat(43), "_".repeat(43), `${newPushKey()}x`]) {
        const refused = yield* Effect.flip(serverKeys(Redacted.make(wrong)))
        assert.strictEqual(refused._tag, "PushSettingsInvalid")
        assert.notInclude(refused.message, wrong)
      }
    })
  )
})
