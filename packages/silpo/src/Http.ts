import { type Duration, Effect, Stream } from "effect"
import type { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { SilpoUnavailable } from "./Errors.ts"

/** Limits for one exchange with Silpo: the whole exchange, body included, ends within `timeout`. */
export interface Bounds {
  readonly timeout: Duration.Input
  readonly maxBytes: number
}

export const mcpBounds: Bounds = { timeout: "15 seconds", maxBytes: 2 * 1024 * 1024 }
export const oauthBounds: Bounds = { timeout: "10 seconds", maxBytes: 64 * 1024 }

const tooLarge = new SilpoUnavailable({ reason: "ResponseTooLarge" })
const network = new SilpoUnavailable({ reason: "Network" })

/**
 * Reads a response body as UTF-8, failing once it passes `maxBytes`. `onText` sees each decoded
 * piece and returns false to stop reading early, for a stream that stays open after it said what
 * was needed.
 */
export const readBody = (
  response: HttpClientResponse.HttpClientResponse,
  maxBytes: number,
  onText: (text: string) => boolean = () => true
): Effect.Effect<string, SilpoUnavailable> => {
  const declared = Number(response.headers["content-length"] ?? "0")
  if (Number.isFinite(declared) && declared > maxBytes) {
    return Effect.fail(tooLarge)
  }
  const decoder = new TextDecoder("utf-8", { fatal: true })
  const pieces: string[] = []
  let received = 0
  return response.stream.pipe(
    Stream.mapError(() => network),
    Stream.runForEachWhile((chunk) => {
      received += chunk.byteLength
      if (received > maxBytes) return Effect.fail(tooLarge)
      return Effect.try({
        try: () => decoder.decode(chunk, { stream: true }),
        catch: () => new SilpoUnavailable({ reason: "MalformedResponse" })
      }).pipe(
        Effect.map((text) => {
          pieces.push(text)
          return onText(text)
        })
      )
    }),
    Effect.map(() => pieces.join(""))
  )
}

/**
 * Sends one request and reads its answer with `read`, all within `bounds.timeout`. Transport
 * failures become `SilpoUnavailable`; no retry happens here, so a write is sent once.
 */
export const exchange = <A, E>(
  http: HttpClient.HttpClient,
  request: HttpClientRequest.HttpClientRequest,
  bounds: Bounds,
  read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E>
): Effect.Effect<A, E | SilpoUnavailable> =>
  http.execute(request).pipe(
    Effect.mapError(() => network),
    Effect.flatMap(read),
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: bounds.timeout,
      orElse: () => Effect.fail(new SilpoUnavailable({ reason: "Timeout" }))
    })
  )

/** Parses JSON text, failing as a malformed response. */
export const parseJson = (text: string): Effect.Effect<unknown, SilpoUnavailable> =>
  Effect.try({
    try: (): unknown => JSON.parse(text),
    catch: () => new SilpoUnavailable({ reason: "MalformedResponse" })
  })
