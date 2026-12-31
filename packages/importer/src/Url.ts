import { classifyAddress, type AddressRefusal } from "./Address.ts"

/** Why a URL is refused before anything is resolved or fetched. */
export type UrlRefusal = "malformed" | "notHttps" | "credentials" | "port" | "tooLong" | "address"

/** A URL the guarded fetcher may try: https, the default port, no credentials. */
export interface CheckedUrl {
  readonly url: URL
  /** The host as written, without brackets. Sent as Host and as the TLS server name. */
  readonly host: string
  /** The address when the host is an IP literal, already checked; none when it is a name. */
  readonly literal: string | undefined
}

export type UrlCheck =
  | { readonly _tag: "Accepted"; readonly checked: CheckedUrl }
  | { readonly _tag: "Refused"; readonly reason: UrlRefusal; readonly address?: AddressRefusal }

/** Longer URLs are refused before parsing: no page needs one, and some servers mishandle them. */
export const maxUrlLength = 2048

/**
 * Checks a URL someone supplied, or a redirect target resolved against the page that sent it.
 * The WHATWG parser has already turned forms like `0x7f.1` or `2130706433` into dotted IPv4, so an
 * IP literal is classified here; a name is classified after DNS resolution.
 */
export const checkUrl = (input: string, base?: URL): UrlCheck => {
  if (input.length > maxUrlLength) {
    return { _tag: "Refused", reason: "tooLong" }
  }
  const url = URL.parse(input, base?.href)
  if (url === null) {
    return { _tag: "Refused", reason: "malformed" }
  }
  if (url.protocol !== "https:") {
    return { _tag: "Refused", reason: "notHttps" }
  }
  if (url.username !== "" || url.password !== "") {
    return { _tag: "Refused", reason: "credentials" }
  }
  if (url.port !== "") {
    return { _tag: "Refused", reason: "port" }
  }
  const bracketed = url.hostname.startsWith("[") && url.hostname.endsWith("]")
  const host = bracketed ? url.hostname.slice(1, -1) : url.hostname
  if (host === "") {
    return { _tag: "Refused", reason: "malformed" }
  }
  url.hash = ""
  const isLiteral = bracketed || /^[0-9.]+$/u.test(host)
  if (!isLiteral) {
    return { _tag: "Accepted", checked: { url, host, literal: undefined } }
  }
  const verdict = classifyAddress(host)
  return verdict._tag === "Public"
    ? { _tag: "Accepted", checked: { url, host, literal: host } }
    : { _tag: "Refused", reason: "address", address: verdict.reason }
}
