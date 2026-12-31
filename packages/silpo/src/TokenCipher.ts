import { type EncryptedSilpoTokens, type HouseholdId, type SilpoConnectionId } from "@refood/domain"
import { Config, Context, Data, DateTime, Effect, Layer, Option, Redacted, Schema } from "effect"
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"

/** Silpo's tokens for one SilpoConnection, as they exist in memory and nowhere else. */
export interface SilpoTokens {
  readonly accessToken: Redacted.Redacted
  readonly refreshToken: Redacted.Redacted
  readonly expiresAt: DateTime.Utc
  readonly scope: string
}

const Plaintext = Schema.Struct({
  accessToken: Schema.NonEmptyString,
  refreshToken: Schema.NonEmptyString,
  expiresAt: Schema.DateTimeUtcFromString,
  scope: Schema.String
})
const toJson = Schema.encodeEffect(Schema.fromJsonString(Plaintext))
const fromJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Plaintext))

/**
 * Stored tokens that do not open: the key id is unknown, the ciphertext was altered, or it was
 * made for another SilpoConnection or Household. Its cause is never logged as is.
 */
export class SilpoTokensUnreadable extends Data.TaggedError("SilpoTokensUnreadable")<{
  readonly reason: "unknownKey" | "tampered"
}> {}

/** What a ciphertext is bound to. A row copied to another connection or Household does not decrypt. */
export interface TokenBinding {
  readonly connectionId: SilpoConnectionId
  readonly householdId: HouseholdId
}

/** The format byte in front of every ciphertext, so a later format can be told apart. */
const formatVersion = 1
const ivLength = 12
const tagLength = 16
const keyLength = 32

const associatedData = (binding: TokenBinding): Buffer =>
  Buffer.from(`refood/silpo-tokens/v1\u0000${binding.connectionId}\u0000${binding.householdId}`, "utf8")

/**
 * The keys tokens are encrypted with: the current one encrypts, and every listed one decrypts, so
 * a new key can take over while older rows are re-encrypted in the background.
 */
export interface TokenKeys {
  readonly currentKeyId: string
  readonly keys: ReadonlyMap<string, Redacted.Redacted<Uint8Array>>
}

/** Encrypts and decrypts SilpoConnection tokens with AES-256-GCM. Only `packages/silpo` has it. */
export class TokenCipher extends Context.Service<
  TokenCipher,
  {
    readonly encrypt: (tokens: SilpoTokens, binding: TokenBinding) => Effect.Effect<EncryptedSilpoTokens>
    readonly decrypt: (
      stored: EncryptedSilpoTokens,
      binding: TokenBinding
    ) => Effect.Effect<SilpoTokens, SilpoTokensUnreadable>
    /** Whether a stored ciphertext uses an older key and should be encrypted again. */
    readonly needsRotation: (stored: EncryptedSilpoTokens) => boolean
  }
>()("@refood/silpo/TokenCipher") {
  /** A cipher over given keys, for tests and for the layer below. */
  static readonly make = (keys: TokenKeys): TokenCipher["Service"] => {
    const current = Option.getOrThrowWith(
      Option.fromNullishOr(keys.keys.get(keys.currentKeyId)),
      () => new Error("The current Silpo token key is not among the keys")
    )
    for (const key of keys.keys.values()) {
      if (Redacted.value(key).length !== keyLength) {
        throw new Error("Every Silpo token key must be 32 bytes")
      }
    }

    const encrypt = (tokens: SilpoTokens, binding: TokenBinding) =>
      Effect.gen(function* () {
        const json = yield* Effect.orDie(
          toJson({
            accessToken: Redacted.value(tokens.accessToken),
            refreshToken: Redacted.value(tokens.refreshToken),
            expiresAt: tokens.expiresAt,
            scope: tokens.scope
          })
        )
        const iv = randomBytes(ivLength)
        const cipher = createCipheriv("aes-256-gcm", Redacted.value(current), iv, { authTagLength: tagLength })
        cipher.setAAD(associatedData(binding))
        const body = Buffer.concat([cipher.update(json, "utf8"), cipher.final()])
        const sealed = Buffer.concat([Buffer.from([formatVersion]), iv, cipher.getAuthTag(), body])
        return { keyId: keys.currentKeyId, ciphertext: sealed.toString("base64url") }
      })

    const decrypt = (stored: EncryptedSilpoTokens, binding: TokenBinding) =>
      Effect.gen(function* () {
        const key = yield* Effect.fromOption(
          Option.fromNullishOr(keys.keys.get(stored.keyId)),
          () => new SilpoTokensUnreadable({ reason: "unknownKey" })
        )
        const sealed = Buffer.from(stored.ciphertext, "base64url")
        const tampered = new SilpoTokensUnreadable({ reason: "tampered" })
        if (sealed.length < 1 + ivLength + tagLength || sealed[0] !== formatVersion) {
          yield* Effect.fail(tampered)
        }
        const iv = sealed.subarray(1, 1 + ivLength)
        const tag = sealed.subarray(1 + ivLength, 1 + ivLength + tagLength)
        const body = sealed.subarray(1 + ivLength + tagLength)
        const json = yield* Effect.try({
          try: () => {
            const decipher = createDecipheriv("aes-256-gcm", Redacted.value(key), iv, { authTagLength: tagLength })
            decipher.setAAD(associatedData(binding))
            decipher.setAuthTag(tag)
            return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8")
          },
          catch: () => tampered
        })
        const plain = yield* Effect.mapError(fromJson(json), () => tampered)
        return {
          accessToken: Redacted.make(plain.accessToken),
          refreshToken: Redacted.make(plain.refreshToken),
          expiresAt: plain.expiresAt,
          scope: plain.scope
        } satisfies SilpoTokens
      })

    return TokenCipher.of({
      encrypt,
      decrypt,
      needsRotation: (stored) => stored.keyId !== keys.currentKeyId
    })
  }

  /**
   * Keys from `Config`: `SILPO_TOKEN_KEYS` lists `id:base64key` pairs separated by commas, each key
   * 32 random bytes, and `SILPO_TOKEN_KEY_ID` names the one that encrypts. Only an app's entry
   * point provides this layer.
   */
  static readonly layer = Layer.effect(
    TokenCipher,
    Effect.gen(function* () {
      const listed = yield* Config.Redacted("SILPO_TOKEN_KEYS")
      const currentKeyId = yield* Config.String("SILPO_TOKEN_KEY_ID")
      const keys = new Map<string, Redacted.Redacted<Uint8Array>>()
      for (const entry of Redacted.value(listed).split(",")) {
        const [id, encoded] = entry.trim().split(":")
        if (id === undefined || id === "" || encoded === undefined) {
          yield* Effect.die(new Error("SILPO_TOKEN_KEYS must list id:base64key pairs"))
          continue
        }
        keys.set(id, Redacted.make(new Uint8Array(Buffer.from(encoded, "base64"))))
      }
      return yield* Effect.try({ try: () => TokenCipher.make({ currentKeyId, keys }), catch: (cause) => cause }).pipe(
        Effect.orDie
      )
    })
  )
}
