import { Effect, Stream } from "effect"
import { HttpBody, HttpClient, HttpClientRequest } from "effect/http"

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
          HttpClientRequest.setBody(
            request,
            HttpBody.uint8Array(new Uint8Array(chunks.flatMap((chunk) => [...chunk])), "application/octet-stream")
          )
        )
      )
    : Effect.succeed(request)
)
