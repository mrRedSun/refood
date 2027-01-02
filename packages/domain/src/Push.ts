// Notifications outside the page: which browsers they go to and what they carry.
import { Schema } from "effect"

/** The push services browsers use: Chrome and its kin, Firefox, Safari, and Edge. */
const pushHosts = ["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"] as const

/**
 * An https address whose host is plain lowercase labels up to the first slash, so there is no room
 * for a port, a user name or a backslash, and every parser reads the same host in it.
 */
const addressPattern = /^https:\/\/((?:[a-z0-9-]+\.)+[a-z]+)\/[\x21-\x7e]*$/u

/**
 * Whether an address a browser gave is a push service's own. The server posts to the address later,
 * so any other one would let a Member send the server wherever they like.
 */
export const isPushServiceAddress = (address: string): boolean => {
  const host = addressPattern.exec(address)?.[1]
  return host !== undefined && pushHosts.some((known) => host === known || host.endsWith(`.${known}`))
}

/**
 * Where one browser is reached, as it says itself (RFC 8030), with the two keys a message to it is
 * encrypted for (RFC 8291): an uncompressed P-256 point of 65 bytes, and a secret of 16.
 */
export const PushSubscription = Schema.Struct({
  endpoint: Schema.NonEmptyString.check(Schema.isMaxLength(2048)),
  p256dh: Schema.String.check(Schema.isPattern(/^B[A-Za-z0-9_-]{86}$/u)),
  auth: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{22}$/u))
})
export type PushSubscription = typeof PushSubscription.Type

/** One notification, already in the words of the browser it goes to. Opening it opens `path`. */
export const PushNotice = Schema.Struct({
  title: Schema.String,
  body: Schema.String,
  /** A page of the web app, such as `/chat?thread=…`. */
  path: Schema.String,
  /** A later notice with the same tag takes the place of this one. */
  tag: Schema.String
})
export type PushNotice = typeof PushNotice.Type
