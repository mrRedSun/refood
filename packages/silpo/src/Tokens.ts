import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import type { EncryptedSilpoTokens, HouseholdId, SilpoConnectionId } from "@refood/domain"
import { Data, Effect, Option, Redacted, Schema } from "effect"
import type { SilpoSettingsShape } from "./Settings.ts"

/**
 * A SilpoConnection's tokens, with the issuer and client they were issued by, so a refresh goes to
 * the same issuer with the same client id. Kept as `Redacted` in memory.
 */
export interface SilpoTokens {
  readonly issuer: string
  readonly clientId: string
  readonly accessToken: Redacted.Redacted
  readonly refreshToken: Option.Option<Redacted.Redacted>
  /** Epoch milliseconds. */
  readonly expiresAt: number
  readonly scope: Option.Option<string>
}

/** The plaintext inside the ciphertext. */
const TokenPayload = Schema.Struct({
  v: Schema.Literal(1),
  issuer: Schema.NonEmptyString,
  clientId: Schema.NonEmptyString,
  accessToken: Schema.NonEmptyString,
  refreshToken: Schema.NullOr(Schema.NonEmptyString),
  expiresAt: Schema.Finite,
  scope: Schema.NullOr(Schema.String)
})
const TokenPayloadJson = Schema.fromJsonString(TokenPayload)

/** Who the ciphertext belongs to. Both go into the associated data. */
export interface TokenBinding {
  readonly connectionId: SilpoConnectionId
  readonly householdId: HouseholdId
}

/** The ciphertext is not readable: another binding, a tampered row or a key that is no longer configured. */
export class TokensUnreadable extends Data.TaggedError("TokensUnreadable")<{
  readonly reason: "UnknownKey" | "Corrupt"
}> {}

const ivLength = 12
const tagLength = 16

/** The associated data: a row copied to another connection or Household does not decrypt. */
const associatedData = (binding: TokenBinding): Buffer =>
  Buffer.from(`refood/silpo-tokens/v1\u0000${binding.connectionId}\u0000${binding.householdId}`, "utf8")

/** AES-256-GCM with a random 96-bit IV; the ciphertext is base64url of IV, encrypted payload and tag. */
export const encryptTokens = (
  settings: Pick<SilpoSettingsShape, "currentKey">,
  tokens: SilpoTokens,
  binding: TokenBinding
): EncryptedSilpoTokens => {
  const payload = Schema.encodeSync(TokenPayloadJson)({
    v: 1,
    issuer: tokens.issuer,
    clientId: tokens.clientId,
    accessToken: Redacted.value(tokens.accessToken),
    refreshToken: Option.match(tokens.refreshToken, { onNone: () => null, onSome: Redacted.value }),
    expiresAt: tokens.expiresAt,
    scope: Option.getOrNull(tokens.scope)
  })
  const iv = randomBytes(ivLength)
  const cipher = createCipheriv("aes-256-gcm", Redacted.value(settings.currentKey.key), iv, {
    authTagLength: tagLength
  })
  cipher.setAAD(associatedData(binding))
  const body = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()])
  return {
    keyId: settings.currentKey.id,
    ciphertext: Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url")
  }
}

export const decryptTokens = (
  settings: Pick<SilpoSettingsShape, "keys">,
  encrypted: EncryptedSilpoTokens,
  binding: TokenBinding
): Effect.Effect<SilpoTokens, TokensUnreadable> => {
  const key = settings.keys.get(encrypted.keyId)
  if (key === undefined) {
    return Effect.fail(new TokensUnreadable({ reason: "UnknownKey" }))
  }
  return Effect.try({
    try: () => {
      const raw = Buffer.from(encrypted.ciphertext, "base64url")
      const decipher = createDecipheriv("aes-256-gcm", Redacted.value(key.key), raw.subarray(0, ivLength), {
        authTagLength: tagLength
      })
      decipher.setAAD(associatedData(binding))
      decipher.setAuthTag(raw.subarray(raw.length - tagLength))
      return Buffer.concat([
        decipher.update(raw.subarray(ivLength, raw.length - tagLength)),
        decipher.final()
      ]).toString("utf8")
    },
    catch: () => new TokensUnreadable({ reason: "Corrupt" })
  }).pipe(
    Effect.flatMap((plaintext) => Schema.decodeUnknownEffect(TokenPayloadJson)(plaintext)),
    Effect.mapError(() => new TokensUnreadable({ reason: "Corrupt" })),
    Effect.map((payload): SilpoTokens => ({
      issuer: payload.issuer,
      clientId: payload.clientId,
      accessToken: Redacted.make(payload.accessToken),
      refreshToken: Option.map(Option.fromNullOr(payload.refreshToken), (token) => Redacted.make(token)),
      expiresAt: payload.expiresAt,
      scope: Option.fromNullOr(payload.scope)
    }))
  )
}
