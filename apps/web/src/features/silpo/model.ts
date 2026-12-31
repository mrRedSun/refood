import { SilpoReturn, type MemberId, type SilpoStatusView } from "@refood/domain"
import { Option, Schema } from "effect"

/** Where the Member stands with Silpo, as Profile and Plan show it. */
export type SilpoLink =
  /** The server has no Silpo set up: nothing to do, and nothing wrong. */
  | { readonly _tag: "NotConfigured" }
  | { readonly _tag: "NotConnected"; readonly householdCart: boolean }
  /** Silpo asks the Member to sign in again. */
  | { readonly _tag: "Reauthorize"; readonly householdCart: boolean }
  | { readonly _tag: "Connected"; readonly shared: boolean; readonly otherShares: boolean }

export const silpoLink = (status: SilpoStatusView, me: MemberId): SilpoLink => {
  if (!status.configured) return { _tag: "NotConfigured" }
  const others = Option.filter(status.householdShared, (connection) => connection.memberId !== me)
  // A cart another Member shares, and can use right now.
  const householdCart = Option.exists(others, (connection) => connection.status === "Connected")
  return Option.match(status.own, {
    onNone: (): SilpoLink => ({ _tag: "NotConnected", householdCart }),
    onSome: (own): SilpoLink =>
      own.status === "Connected"
        ? { _tag: "Connected", shared: own.sharedWithHousehold, otherShares: Option.isSome(others) }
        : { _tag: "Reauthorize", householdCart }
  })
}

/** Whether there is a cart this Member can fill: their own, or the one the Household shares. */
export const hasCart = (link: SilpoLink): boolean =>
  link._tag === "Connected" || (link._tag !== "NotConfigured" && link.householdCart)

const decodeReturn = Schema.decodeUnknownOption(SilpoReturn)

/**
 * How connecting ended, when `/silpo/callback` has just sent the browser back to this address, and
 * the address without that note.
 */
export const readSilpoReturn = (
  href: string
): Option.Option<{ readonly result: SilpoReturn; readonly rest: string }> => {
  const url = new URL(href, "http://refood.invalid")
  return Option.map(decodeReturn(url.searchParams.get("silpo")), (result) => {
    url.searchParams.delete("silpo")
    return { result, rest: `${url.pathname}${url.search}${url.hash}` }
  })
}
