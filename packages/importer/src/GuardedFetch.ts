import { Config, Context, Data, type Duration, Effect, Layer, Schema, type Scope } from "effect"
import type { IncomingMessage } from "node:http"
import { lookup } from "node:dns/promises"
import type { LookupAddress, LookupOptions } from "node:dns"
import { request as httpsRequest } from "node:https"
import type { Readable } from "node:stream"
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib"
import {
  type AddressRefusal,
  classifyAddress,
  classifyAddressExcept,
  type DeniedRange,
  parseDenyList
} from "./Address.ts"
import { type CheckedUrl, checkUrl, type UrlRefusal } from "./Url.ts"

// ---------------------------------------------------------------------------------------------
// Errors. They stay in memory: callers map them to an ImportFailure or an HTTP status, and none
// carries the URL, so none can leak it into a log.
// ---------------------------------------------------------------------------------------------

/** The URL, an address it resolved to, a redirect or the response broke a rule; fetching again will not help. */
export class FetchRefused extends Data.TaggedError("FetchRefused")<{
  readonly reason: UrlRefusal | "host" | "tooManyRedirects" | "contentType"
  readonly address?: AddressRefusal | undefined
}> {}

/** The response declared or delivered more bytes than the limit. */
export class FetchTooLarge extends Data.TaggedError("FetchTooLarge") {}

/** The whole fetch, redirects included, took longer than the limit. */
export class FetchTimedOut extends Data.TaggedError("FetchTimedOut") {}

/** The name did not resolve, the connection failed, or the server answered with an error status. */
export class FetchFailed extends Data.TaggedError("FetchFailed")<{
  readonly reason: "dns" | "network" | "status"
  readonly status?: number | undefined
  /** For a status: the host that answered, after any redirect, and what its `Retry-After` says. */
  readonly host?: string | undefined
  readonly retryAfter?: string | undefined
  readonly cause?: unknown
}> {}

export type FetchError = FetchRefused | FetchTooLarge | FetchTimedOut | FetchFailed

// ---------------------------------------------------------------------------------------------
// The two seams: name resolution and an HTTPS request pinned to one address.
// ---------------------------------------------------------------------------------------------

export interface ResolvedAddress {
  readonly address: string
  readonly family: 4 | 6
}

/** Resolves a host name to every address it has. Replaced by a scripted resolver in tests. */
export class DnsResolver extends Context.Service<
  DnsResolver,
  { readonly resolve: (host: string) => Effect.Effect<readonly ResolvedAddress[], FetchFailed> }
>()("@refood/importer/DnsResolver") {
  /** The system resolver, as Node's `dns.lookup` sees it (hosts file included). */
  static readonly layer = Layer.succeed(DnsResolver, {
    resolve: (host) =>
      Effect.tryPromise({
        try: () => lookup(host, { all: true, order: "verbatim" }),
        catch: (cause) => new FetchFailed({ reason: "dns", cause })
      }).pipe(
        Effect.map((answers) =>
          answers.map((answer): ResolvedAddress => ({ address: answer.address, family: answer.family === 6 ? 6 : 4 }))
        )
      )
  })
}

/** One GET request, connected to `address` whatever DNS says now, with `host` as Host and TLS server name. */
export interface PinnedRequest {
  readonly url: URL
  readonly host: string
  readonly address: ResolvedAddress
  readonly headers: Readonly<Record<string, string>>
}

export class BodyTooLarge extends Data.TaggedError("BodyTooLarge") {}

export interface TransportResponse {
  readonly status: number
  /** A response header by its lower-case name. */
  readonly header: (name: string) => string | undefined
  /** Reads the body, decoded from its content encoding, failing once it passes `maxBytes`. */
  readonly readBody: (maxBytes: number) => Effect.Effect<Uint8Array, BodyTooLarge | FetchFailed>
}

/**
 * Sends a pinned request. The response stays open until the scope closes, which also ends the
 * connection on interruption.
 */
export class HttpsTransport extends Context.Service<
  HttpsTransport,
  { readonly send: (request: PinnedRequest) => Effect.Effect<TransportResponse, FetchFailed, Scope.Scope> }
>()("@refood/importer/HttpsTransport") {
  static readonly layer = Layer.succeed(HttpsTransport, { send: (request) => sendPinned(request) })
}

/**
 * A `lookup` for `https.request` that ignores the name it is asked about and answers with the
 * address that was checked, so a second DNS answer cannot move the connection elsewhere.
 */
export const pinnedLookup =
  (pinned: ResolvedAddress) =>
  (
    _hostname: string,
    options: LookupOptions,
    callback: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void
  ): void => {
    if (options.all === true) {
      callback(null, [{ address: pinned.address, family: pinned.family }])
    } else {
      callback(null, pinned.address, pinned.family)
    }
  }

const networkFailure = (cause: unknown) => new FetchFailed({ reason: "network", cause })

/** Content encodings the fetcher decodes. A stacked one ("gzip, br") or any other is refused. */
const decodableEncodings = new Set(["identity", "gzip", "x-gzip", "deflate", "br"])

/** The content encoding of a response, in lower case; `identity` when none is declared. */
const encodingOf = (header: string | undefined): string => {
  const encoding = (header ?? "").trim().toLowerCase()
  return encoding === "" ? "identity" : encoding
}

/** Decodes the body; `interpret` has already refused any encoding outside `decodableEncodings`. */
const decoded = (response: IncomingMessage): Readable => {
  const header = response.headers["content-encoding"]
  switch (encodingOf(Array.isArray(header) ? header.join(",") : header)) {
    case "gzip":
    case "x-gzip":
      return response.pipe(createGunzip())
    case "deflate":
      return response.pipe(createInflate())
    case "br":
      return response.pipe(createBrotliDecompress())
    default:
      return response
  }
}

const readLimited = (response: IncomingMessage, maxBytes: number) =>
  Effect.callback<Uint8Array, BodyTooLarge | FetchFailed>((resume) => {
    const body = decoded(response)
    const chunks: Buffer[] = []
    let size = 0
    // Resumed once: an `end` or `error` that follows the size limit is ignored.
    let done = false
    const finish = (result: Effect.Effect<Uint8Array, BodyTooLarge | FetchFailed>) => {
      if (!done) {
        done = true
        resume(result)
      }
    }
    body.on("data", (chunk: Buffer) => {
      if (done) {
        return
      }
      size += chunk.length
      if (size > maxBytes) {
        finish(Effect.fail(new BodyTooLarge()))
        body.destroy()
        response.destroy()
        return
      }
      chunks.push(chunk)
    })
    body.on("end", () => {
      finish(Effect.succeed(new Uint8Array(Buffer.concat(chunks))))
    })
    const failed = (cause: unknown) => {
      finish(Effect.fail(networkFailure(cause)))
    }
    body.on("error", failed)
    if (body !== response) {
      response.on("error", failed)
    }
    return Effect.sync(() => {
      body.destroy()
      response.destroy()
    })
  })

const sendPinned = (pinned: PinnedRequest): Effect.Effect<TransportResponse, FetchFailed, Scope.Scope> =>
  Effect.gen(function* () {
    const isLiteral = classifyAddress(pinned.host)._tag === "Public"
    const request = yield* Effect.acquireRelease(
      Effect.sync(() =>
        httpsRequest({
          protocol: "https:",
          hostname: pinned.host,
          port: 443,
          method: "GET",
          path: `${pinned.url.pathname}${pinned.url.search}`,
          headers: pinned.headers,
          // TLS forbids an IP address as the server name; a literal is verified against the certificate's IP entries.
          ...(isLiteral ? {} : { servername: pinned.host }),
          lookup: pinnedLookup(pinned.address),
          // A fresh connection per request, so no pooled socket skips the pinned lookup.
          agent: false
        })
      ),
      (outgoing) => Effect.sync(() => outgoing.destroy())
    )
    const response = yield* Effect.callback<IncomingMessage, FetchFailed>((resume) => {
      request.once("response", (incoming) => {
        resume(Effect.succeed(incoming))
      })
      request.once("error", (cause) => {
        resume(Effect.fail(networkFailure(cause)))
      })
      request.end()
    })
    yield* Effect.addFinalizer(() => Effect.sync(() => response.destroy()))
    return {
      status: response.statusCode ?? 0,
      header: (name: string) => {
        const value = response.headers[name]
        return Array.isArray(value) ? value[0] : value
      },
      readBody: (maxBytes: number) => readLimited(response, maxBytes)
    }
  })

// ---------------------------------------------------------------------------------------------
// The fetcher.
// ---------------------------------------------------------------------------------------------

export interface FetchLimits {
  /** For the whole fetch, every redirect included. */
  readonly timeout: Duration.Input
  /** Of the decoded body. */
  readonly maxBytes: number
  /** Media types accepted, in lower case, such as `text/html`. */
  readonly contentTypes: readonly string[]
  /** The hosts the fetch may reach, checked on every hop before it connects; any public one when absent. */
  readonly hosts?: ReadonlySet<string>
  /** Sent as the User-Agent in place of `refood-importer`. */
  readonly userAgent?: string
}

export interface Fetched {
  /** Where the body came from, after redirects. */
  readonly url: URL
  readonly contentType: string
  /** The `charset` parameter of the Content-Type header, in lower case, if it had one. */
  readonly charset: string | undefined
  readonly body: Uint8Array
}

/** Redirects followed before the fetch is refused. */
export const maxRedirects = 5

const redirectStatuses = new Set([301, 302, 303, 307, 308])

/** The media type of a Content-Type header, in lower case and without parameters. */
export const mediaTypeOf = (header: string | undefined): string | undefined => {
  const type = header?.split(";")[0]?.trim().toLowerCase()
  return type === undefined || type === "" ? undefined : type
}

type Hop =
  { readonly _tag: "Redirect"; readonly location: string } | { readonly _tag: "Body"; readonly fetched: Fetched }

/**
 * The first answer, once every answer is public and off the deny list: a name that also points
 * inward is refused, not raced.
 */
const pickPublic = (
  answers: readonly ResolvedAddress[],
  denied: readonly DeniedRange[]
): Effect.Effect<ResolvedAddress, FetchFailed | FetchRefused> => {
  for (const answer of answers) {
    const verdict = classifyAddressExcept(answer.address, denied)
    if (verdict._tag === "Refused") {
      return Effect.fail(new FetchRefused({ reason: "address", address: verdict.reason }))
    }
  }
  const first = answers[0]
  return first === undefined ? Effect.fail(new FetchFailed({ reason: "dns" })) : Effect.succeed(first)
}

/** Reads one response: a redirect to follow, or a body within the limits. */
const interpret = (response: TransportResponse, url: URL, limits: FetchLimits): Effect.Effect<Hop, FetchError> => {
  if (redirectStatuses.has(response.status)) {
    const location = response.header("location")
    return location === undefined
      ? Effect.fail(new FetchFailed({ reason: "status", status: response.status }))
      : Effect.succeed({ _tag: "Redirect", location })
  }
  if (response.status < 200 || response.status > 299) {
    const retryAfter = response.header("retry-after")
    return Effect.fail(new FetchFailed({ reason: "status", status: response.status, host: url.hostname, retryAfter }))
  }
  const contentType = mediaTypeOf(response.header("content-type"))
  if (
    contentType === undefined ||
    !limits.contentTypes.includes(contentType) ||
    !decodableEncodings.has(encodingOf(response.header("content-encoding")))
  ) {
    return Effect.fail(new FetchRefused({ reason: "contentType" }))
  }
  const declared = Number(response.header("content-length") ?? "0")
  if (Number.isFinite(declared) && declared > limits.maxBytes) {
    return Effect.fail(new FetchTooLarge())
  }
  return response.readBody(limits.maxBytes).pipe(
    Effect.catchTag("BodyTooLarge", () => Effect.fail(new FetchTooLarge())),
    Effect.map((body): Hop => ({
      _tag: "Body",
      fetched: { url, contentType, charset: charsetOf(response.header("content-type")), body }
    }))
  )
}

/** The `charset` parameter of a Content-Type header, in lower case. */
export const charsetOf = (header: string | undefined): string | undefined => {
  const match = /;\s*charset\s*=\s*"?([\w.:-]+)"?/iu.exec(header ?? "")
  return match?.[1]?.toLowerCase()
}

/**
 * `REFOOD_FETCH_DENY`: comma-separated IPv4 and IPv6 addresses or CIDR ranges that are public but
 * lead back to the deployment, such as the host's own public addresses. The fetcher refuses them as
 * `self`, so a page cannot redirect to the host's public interface and reach what listens there.
 * Optional; an entry that is not an address or range fails at start-up.
 */
export const fetchDenyList: Config.Config<readonly DeniedRange[]> = Config.schema(
  Schema.String.check(
    Schema.makeFilter(
      (text: string) => parseDenyList(text) !== undefined || "every entry must be an IPv4 or IPv6 address or CIDR range"
    )
  ),
  "REFOOD_FETCH_DENY"
).pipe(
  Config.withDefault(""),
  Config.map((text) => parseDenyList(text) ?? [])
)

/**
 * Fetches a URL someone supplied, for recipe pages, images and OAuth client metadata documents:
 * `https` on the default port only, every address the name resolves to must be public, the
 * connection goes to the checked address with the original Host and server name, each redirect
 * repeats the whole check, and time, size and content type are limited. Addresses on
 * `REFOOD_FETCH_DENY` are refused as `self`.
 */
export class GuardedFetch extends Context.Service<
  GuardedFetch,
  { readonly get: (url: string, limits: FetchLimits) => Effect.Effect<Fetched, FetchError> }
>()("@refood/importer/GuardedFetch") {
  /**
   * Needs a `DnsResolver` and an `HttpsTransport`; `GuardedFetch.layerLive` supplies Node's. Reads
   * `REFOOD_FETCH_DENY` once, while the layer is built.
   */
  static readonly layer = Layer.effect(
    GuardedFetch,
    Effect.gen(function* () {
      const resolver = yield* DnsResolver
      const transport = yield* HttpsTransport
      const denied = yield* fetchDenyList

      const addressFor = (checked: CheckedUrl): Effect.Effect<ResolvedAddress, FetchFailed | FetchRefused> => {
        if (checked.literal !== undefined) {
          // `checkUrl` has classified the literal already; only the deny list is left.
          const verdict = classifyAddressExcept(checked.literal, denied)
          return verdict._tag === "Refused"
            ? Effect.fail(new FetchRefused({ reason: "address", address: verdict.reason }))
            : Effect.succeed({ address: checked.literal, family: checked.literal.includes(":") ? 6 : 4 })
        }
        return resolver.resolve(checked.host).pipe(Effect.flatMap((answers) => pickPublic(answers, denied)))
      }

      const hop = (checked: CheckedUrl, limits: FetchLimits): Effect.Effect<Hop, FetchError> =>
        Effect.scoped(
          addressFor(checked).pipe(
            Effect.flatMap((address) =>
              transport.send({
                url: checked.url,
                host: checked.host,
                address,
                headers: {
                  // Some servers answer 406 to a list with no fallback; the type is checked on the answer.
                  accept: `${limits.contentTypes.join(", ")}, */*;q=0.1`,
                  "accept-encoding": "gzip, deflate, br",
                  "user-agent": limits.userAgent ?? "refood-importer"
                }
              })
            ),
            Effect.flatMap((response) => interpret(response, checked.url, limits))
          )
        )

      const follow = (target: string, base: URL | undefined, redirects: number, limits: FetchLimits) =>
        Effect.suspend((): Effect.Effect<Fetched, FetchError> => {
          const check = checkUrl(target, base)
          if (check._tag === "Refused") {
            return Effect.fail(new FetchRefused({ reason: check.reason, address: check.address }))
          }
          if (limits.hosts !== undefined && !limits.hosts.has(check.checked.host)) {
            return Effect.fail(new FetchRefused({ reason: "host" }))
          }
          return hop(check.checked, limits).pipe(
            Effect.flatMap((result) => {
              if (result._tag === "Body") {
                return Effect.succeed(result.fetched)
              }
              return redirects >= maxRedirects
                ? Effect.fail(new FetchRefused({ reason: "tooManyRedirects" }))
                : follow(result.location, check.checked.url, redirects + 1, limits)
            })
          )
        })

      const get = (input: string, limits: FetchLimits) =>
        follow(input, undefined, 0, limits).pipe(
          Effect.timeoutOrElse({ duration: limits.timeout, orElse: () => Effect.fail(new FetchTimedOut()) }),
          Effect.withSpan("GuardedFetch.get")
        )

      return GuardedFetch.of({ get })
    })
  )

  /** The fetcher over Node's resolver and HTTPS client. */
  static readonly layerLive = GuardedFetch.layer.pipe(Layer.provide([DnsResolver.layer, HttpsTransport.layer]))
}
