import { Effect, Stream } from "effect"
import { HttpBody, HttpClient, HttpClientRequest } from "effect/http"

/** The chunks as one array of bytes, without copying a lone one. */
const joined = (chunks: readonly Uint8Array[]): Uint8Array => {
  const [first, ...rest] = chunks
  if (first !== undefined && rest.length === 0) return first
  const whole = new Uint8Array(chunks.reduce((length, chunk) => length + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    whole.set(chunk, offset)
    offset += chunk.length
  }
  return whole
}

/**
 * Reads a streamed request body into memory before it is sent. Chrome streams an upload only over
 * HTTP/2, so on plain HTTP, as with the dev server, it would fail; and every upload here is one
 * image already in memory.
 */
export const wholeBodies = HttpClient.mapRequestEffect((request) =>
  request.body._tag === "Stream"
    ? request.body.stream.pipe(
        // The web app's own streams are bytes it already holds, which cannot fail.
        Stream.orDie,
        Stream.runCollect,
        Effect.map((chunks) =>
          HttpClientRequest.setBody(request, HttpBody.uint8Array(joined(chunks), "application/octet-stream"))
        )
      )
    : Effect.succeed(request)
)
