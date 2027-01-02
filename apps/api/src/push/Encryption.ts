// What one push service needs to take a message and one browser to read it: the message encrypted
// for that browser (RFC 8291), and the server's signature over where it goes (VAPID, RFC 8292).
import type { PushSubscription } from "@refood/domain"
import { Data, Effect, Redacted } from "effect"
import { SignJWT } from "jose"
import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  type ECDH,
  hkdfSync,
  type KeyObject,
  randomBytes
} from "node:crypto"

/** `REFOOD_PUSH_PRIVATE_KEY` is not a key. The message never repeats it. */
export class PushSettingsInvalid extends Data.TaggedError("PushSettingsInvalid")<{ readonly message: string }> {}

/** The server's own key pair. Browsers subscribe with the public half, so a new pair ends every subscription. */
export interface ServerKeys {
  readonly signingKey: KeyObject
  readonly publicKey: string
}

const curve = "prime256v1"
const fromBase64Url = (text: string) => Buffer.from(text, "base64url")

/** Parses the private key: 32 bytes in base64url, as a JWK's `d`. */
export const serverKeys = (privateKey: Redacted.Redacted): Effect.Effect<ServerKeys, PushSettingsInvalid> =>
  Effect.try({
    try: () => {
      const d = Redacted.value(privateKey)
      if (!/^[A-Za-z0-9_-]{43}$/u.test(d)) throw new Error("not 32 bytes")
      const pair = createECDH(curve)
      pair.setPrivateKey(fromBase64Url(d))
      const point = pair.getPublicKey()
      const jwk = {
        kty: "EC",
        crv: "P-256",
        d,
        x: point.subarray(1, 33).toString("base64url"),
        y: point.subarray(33).toString("base64url")
      }
      return { signingKey: createPrivateKey({ key: jwk, format: "jwk" }), publicKey: point.toString("base64url") }
    },
    // The cause stays out: it could repeat the key.
    catch: () =>
      new PushSettingsInvalid({
        message: "REFOOD_PUSH_PRIVATE_KEY must be a P-256 private key: 32 bytes in base64url, 43 characters"
      })
  })

const derive = (secret: Uint8Array, salt: Uint8Array, info: Uint8Array | string, length: number) =>
  Buffer.from(hkdfSync("sha256", secret, salt, info, length))

/** The most a push service has to take (RFC 8030), which is also the one record everything is in. */
const recordSize = 4096

/**
 * Encrypts for one browser with a key pair and salt used once, as `aes128gcm` (RFC 8188) in one
 * record. Throws when the browser's `p256dh` is not a point on the curve.
 */
export const encryptWith = (
  once: { readonly pair: ECDH; readonly salt: Uint8Array },
  browser: Pick<PushSubscription, "auth" | "p256dh">,
  text: string
): Uint8Array<ArrayBuffer> => {
  const theirs = fromBase64Url(browser.p256dh)
  const ours = once.pair.getPublicKey()
  const shared = derive(
    once.pair.computeSecret(theirs),
    fromBase64Url(browser.auth),
    Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]),
    32
  )
  const key = derive(shared, once.salt, "Content-Encoding: aes128gcm\0", 16)
  const nonce = derive(shared, once.salt, "Content-Encoding: nonce\0", 12)
  const cipher = createCipheriv("aes-128-gcm", key, nonce)
  const header = Buffer.alloc(5)
  header.writeUInt32BE(recordSize, 0)
  header.writeUInt8(ours.length, 4)
  // The 2 marks the last record.
  const sealed = [cipher.update(text, "utf8"), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]
  return new Uint8Array(Buffer.concat([once.salt, header, ours, ...sealed]))
}

export const encrypt = (browser: Pick<PushSubscription, "auth" | "p256dh">, text: string) => {
  const pair = createECDH(curve)
  pair.generateKeys()
  return encryptWith({ pair, salt: randomBytes(16) }, browser, text)
}

/** Says to one push service, for the next hours, that this server is the one the browser subscribed to. */
export const authorization = (
  keys: ServerKeys,
  options: { readonly endpoint: string; readonly contact: string; readonly nowSeconds: number }
): Promise<string> =>
  new SignJWT()
    .setProtectedHeader({ alg: "ES256", typ: "JWT" })
    .setAudience(new URL(options.endpoint).origin)
    .setExpirationTime(options.nowSeconds + 12 * 60 * 60)
    .setSubject(options.contact)
    .sign(keys.signingKey)
    .then((token) => `vapid t=${token}, k=${keys.publicKey}`)
