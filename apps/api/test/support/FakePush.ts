// Browsers that take notifications, and the push services that carry them, without the internet.
import { PushNotice, type PushSubscriptionRequest } from "@refood/domain"
import { Effect, Layer, Schema } from "effect"
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http"
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto"

/** A new server key, made for the test run. */
export const newPushKey = () => {
  const pair = createECDH("prime256v1")
  pair.generateKeys()
  return pair.getPrivateKey().toString("base64url").padStart(43, "A")
}

const decodeNotice = Schema.decodeUnknownSync(Schema.fromJsonString(PushNotice))

export interface PushBrowser {
  readonly subscription: PushSubscriptionRequest
  readonly read: (body: Uint8Array) => PushNotice
}

/** A browser with keys of its own, which reads what is sent to it as RFC 8291 says a browser does. */
export const pushBrowser = (
  name: string,
  locale: PushSubscriptionRequest["locale"] = "en",
  host = "web.push.apple.com"
): PushBrowser => {
  const pair = createECDH("prime256v1")
  const ours = pair.generateKeys()
  const auth = randomBytes(16)
  const subscription = {
    endpoint: `https://${host}/${name}`,
    p256dh: ours.toString("base64url"),
    auth: auth.toString("base64url"),
    locale
  }
  return {
    subscription,
    read: (body) => {
      const salt = body.subarray(0, 16)
      const theirs = body.subarray(21, 21 + 65)
      const info = Buffer.concat([Buffer.from("WebPush: info\0"), ours, theirs])
      const shared = new Uint8Array(hkdfSync("sha256", pair.computeSecret(theirs), auth, info, 32))
      const derived = (of: string, length: number) =>
        new Uint8Array(hkdfSync("sha256", shared, salt, `Content-Encoding: ${of}\0`, length))
      const decipher = createDecipheriv("aes-128-gcm", derived("aes128gcm", 16), derived("nonce", 12))
      decipher.setAuthTag(body.subarray(-16))
      const text = Buffer.concat([decipher.update(body.subarray(86, -16)), decipher.final()])
      return decodeNotice(text.subarray(0, text.lastIndexOf(2)).toString("utf8"))
    }
  }
}

export interface SentPush {
  readonly url: string
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly body: Uint8Array
}

/** Push services that keep what they are sent. `answer` says what each address answers: 201 unless it says otherwise. */
export const pushServices = (
  answer: (url: string) => Effect.Effect<Response> = () => Effect.succeed(new Response(null, { status: 201 }))
) => {
  const sent: SentPush[] = []
  const bodyOf = (request: HttpClientRequest.HttpClientRequest) =>
    request.body._tag === "Uint8Array" ? request.body.body : new Uint8Array()
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.suspend(() => {
        sent.push({ url: request.url, headers: request.headers, body: bodyOf(request) })
        return Effect.map(answer(request.url), (response) => HttpClientResponse.fromWeb(request, response))
      })
    )
  )
  return { sent, http, to: (name: string) => sent.filter(({ url }) => url.endsWith(`/${name}`)) }
}
