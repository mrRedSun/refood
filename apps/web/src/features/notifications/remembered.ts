// What this device remembers about notifications. A browser that refuses storage throws; nothing is
// remembered then, and they are off again on the next visit.
import { Option, Schema } from "effect"
import { nothingRemembered, Remembered } from "./model/notifications.ts"

export const notificationsKey = "refood.notifications"

const RememberedJson = Schema.fromJsonString(Remembered)
const decode = Schema.decodeUnknownOption(RememberedJson)
const encode = Schema.encodeSync(RememberedJson)

export const readRemembered = (): Remembered => {
  try {
    return Option.getOrElse(
      Option.flatMap(Option.fromNullOr(window.localStorage.getItem(notificationsKey)), decode),
      () => nothingRemembered
    )
  } catch {
    return nothingRemembered
  }
}

export const writeRemembered = (remembered: Remembered): void => {
  try {
    window.localStorage.setItem(notificationsKey, encode(remembered))
  } catch {
    // Refused: see above.
  }
}
