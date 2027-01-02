import { Effect, Option, Schema, Stream } from "effect"

export interface BrowserOptions {
  /** The app's public origin, as `PUBLIC_URL` names it. Its addresses are sent to `appAddress`. */
  readonly appOrigin: string
  /** Where the app really listens, such as `http://127.0.0.1:41234`. */
  readonly appAddress: string
  /** The test issuer's address. Every other host is refused, so the suite never leaves localhost. */
  readonly issuer: string
}

export interface RequestOptions {
  readonly json?: unknown
  readonly form?: Readonly<Record<string, string>>
  /** A raw body, sent as `application/octet-stream`. */
  readonly bytes?: Uint8Array
  /** Further headers, such as a bearer token. */
  readonly headers?: Readonly<Record<string, string>>
  /**
   * The `Origin` header. A browser sends the page's origin on every request that is not a plain
   * `GET`, so that is the default; pass a string to send another, or `null` to send none.
   */
  readonly origin?: string | null
}

/** A response as the suite reads it, with the body already read. */
export interface Page {
  readonly status: number
  readonly headers: Headers
  /** The address the response came from, on the app's public origin when it is the app's. */
  readonly url: string
  readonly text: string
}

const redirects = new Set([301, 302, 303, 307, 308])

/**
 * A browser over real HTTP: it keeps the app's cookies as a browser would (set, replace, and drop
 * on an empty value or `Max-Age=0`), sends `Origin` the way a browser does, and follows redirects
 * by hand across the app and the test issuer. The app sits behind its public origin, as behind
 * the TLS proxy it runs behind in production, so addresses on that origin go to its socket.
 */
export const makeBrowser = (options: BrowserOptions) => {
  const jar = new Map<string, string>()

  const target = (address: string): { readonly url: URL; readonly isApp: boolean } => {
    const url = new URL(address, options.appOrigin)
    if (url.origin === options.appOrigin) {
      return { url: new URL(`${url.pathname}${url.search}`, options.appAddress), isApp: true }
    }
    if (url.origin === new URL(options.issuer).origin) {
      return { url, isApp: false }
    }
    throw new Error(`The test browser only talks to the app and the test issuer, not ${url.origin}`)
  }

  const keepCookies = (response: Response) => {
    for (const header of response.headers.getSetCookie()) {
      const [pair = "", ...attributes] = header.split(";").map((part) => part.trim())
      const separator = pair.indexOf("=")
      const name = pair.slice(0, separator)
      const value = pair.slice(separator + 1)
      const expired = attributes.some((attribute) => attribute.toLowerCase() === "max-age=0")
      if (value === "" || expired) {
        jar.delete(name)
      } else {
        jar.set(name, value)
      }
    }
  }

  /** Sends a request, and answers once the headers are in. Interrupting it closes the connection. */
  const exchange = (method: string, address: string, request: RequestOptions, signal: AbortSignal) => {
    const { url, isApp } = target(address)
    const headers = new Headers(request.headers)
    if (isApp && jar.size > 0) {
      headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "))
    }
    const origin = request.origin === undefined ? (method === "GET" ? null : options.appOrigin) : request.origin
    if (isApp && origin !== null) {
      headers.set("origin", origin)
    }
    let body: string | Uint8Array<ArrayBuffer> | null = null
    if (request.json !== undefined) {
      headers.set("content-type", "application/json")
      body = JSON.stringify(request.json)
    } else if (request.form !== undefined) {
      headers.set("content-type", "application/x-www-form-urlencoded")
      body = new URLSearchParams({ ...request.form }).toString()
    } else if (request.bytes !== undefined) {
      headers.set("content-type", "application/octet-stream")
      body = new Uint8Array(request.bytes)
    }
    return { url, isApp, response: fetch(url, { method, headers, body, redirect: "manual", signal }) }
  }

  const send = (method: string, address: string, request: RequestOptions) =>
    Effect.promise(async (signal): Promise<Page> => {
      const { isApp, response: answered, url } = exchange(method, address, request, signal)
      const response = await answered
      if (isApp) {
        keepCookies(response)
      }
      const publicUrl = isApp ? new URL(`${url.pathname}${url.search}`, options.appOrigin).href : url.href
      return { status: response.status, headers: response.headers, url: publicUrl, text: await response.text() }
    })

  /**
   * The `data:` of each server-sent event of a response, as it arrives. Ending the stream early
   * closes the connection, as a browser that goes away does.
   */
  const listen = (method: string, address: string, request: RequestOptions = {}): Stream.Stream<string> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const controller = yield* Effect.acquireRelease(
          Effect.sync(() => new AbortController()),
          (open) =>
            Effect.sync(() => {
              open.abort()
            })
        )
        const response = yield* Effect.promise(() => exchange(method, address, request, controller.signal).response)
        const { body } = response
        if (response.status !== 200 || body === null) {
          return yield* Effect.die(new Error(`${method} ${address} answered ${response.status.toString()}`))
        }
        return Stream.fromReadableStream({ evaluate: () => body, onError: (cause) => cause }).pipe(
          Stream.orDie,
          Stream.decodeText(),
          Stream.splitLines,
          Stream.filter((line) => line.startsWith("data:")),
          Stream.map((line) => line.slice("data:".length).trim())
        )
      })
    )

  /** One request, without following redirects. */
  const request = (method: string, address: string, request: RequestOptions = {}) => send(method, address, request)

  /**
   * A request that follows redirects as a browser navigating would: a 303 (and a 301 or 302 after
   * a form post) becomes a `GET`, up to ten hops.
   */
  const navigate = (method: string, address: string, request: RequestOptions = {}) =>
    Effect.gen(function* () {
      let page = yield* send(method, address, request)
      let current = { method, request }
      for (let hop = 0; redirects.has(page.status); hop += 1) {
        if (hop === 10) {
          yield* Effect.die(new Error(`Too many redirects from ${address}`))
        }
        const location = new URL(page.headers.get("location") ?? "", page.url).href
        current = page.status === 307 || page.status === 308 ? current : { method: "GET", request: {} }
        page = yield* send(current.method, location, current.request)
      }
      return page
    })

  const cookie = (name: string): Option.Option<string> => Option.fromNullishOr(jar.get(name))

  return { request, listen, navigate, cookie }
}

export type Browser = ReturnType<typeof makeBrowser>

/** The JSON body of a page, decoded with `schema`. A body of another shape is a defect. */
export const json = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, page: Page) =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(page.text).pipe(Effect.orDie)
