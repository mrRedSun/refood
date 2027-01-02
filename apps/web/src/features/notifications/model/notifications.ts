// Where notifications stand in this browser, from what the server, the browser and the Member each say.
import { MemberId, type PushAvailability } from "@refood/domain"
import { Option, Schema } from "effect"

/** What this kind of browser can do. An iPhone has notifications only for an app on its home screen. */
export type Support = "supported" | "needsHomeScreen" | "unsupported"

/** The browser's answer to whether refood may show notifications; `default` is not asked yet. */
export type Permission = "default" | "granted" | "denied"

/** What this device remembers: who turned notifications on here, and whether they were offered. */
export const Remembered = Schema.Struct({
  onFor: Schema.NullOr(MemberId),
  offered: Schema.Boolean
})
export type Remembered = typeof Remembered.Type

export const nothingRemembered: Remembered = { onFor: null, offered: false }

export type Notifications =
  /** The server sends none, this browser has none, or the server has not answered. */
  | { readonly _tag: "Hidden" }
  | { readonly _tag: "NeedsHomeScreen" }
  /** The browser was told to refuse, and only its own settings change that. */
  | { readonly _tag: "Blocked" }
  | { readonly _tag: "Off"; readonly publicKey: string }
  | { readonly _tag: "Turning"; readonly to: boolean }
  | { readonly _tag: "On"; readonly publicKey: string }

export const notificationsOf = (facts: {
  readonly availability: Option.Option<PushAvailability>
  readonly support: Support
  readonly permission: Permission
  readonly remembered: Remembered
  readonly member: MemberId
  /** Where the switch is on its way to. */
  readonly turning: Option.Option<boolean>
}): Notifications => {
  const { availability, support, permission, remembered, member, turning } = facts
  if (Option.isNone(availability) || availability.value._tag === "Off") return { _tag: "Hidden" }
  const { publicKey } = availability.value
  switch (support) {
    case "unsupported":
      return { _tag: "Hidden" }
    case "needsHomeScreen":
      return { _tag: "NeedsHomeScreen" }
    case "supported":
      if (permission === "denied") return { _tag: "Blocked" }
      if (Option.isSome(turning)) return { _tag: "Turning", to: turning.value }
      return permission === "granted" && remembered.onFor === member
        ? { _tag: "On", publicKey }
        : { _tag: "Off", publicKey }
  }
}

/** A page of refood the worker asks for, and never an address of another site. */
export const isAppPath = (path: unknown): path is string => typeof path === "string" && /^\/(?![/\\])/u.test(path)
