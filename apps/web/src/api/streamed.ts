import { Effect, Stream } from "effect"
import { ApiUnavailable } from "./errors.ts"

/**
 * The longest a stream may bring no event before it counts as lost. The server's keep-alive comments
 * are not events, so this is well above any step of a turn or an import.
 */
export const silenceLimit = "3 minutes"

const lost = () => Stream.fail(new ApiUnavailable({ cause: "stream" }))

/**
 * A call that answered with server-sent events, as one stream. A connection that breaks or falls
 * silent after the answer began is `ApiUnavailable`; the call's own refusals stay as they are.
 * Interrupting the stream closes the request.
 */
export const streamed = <A, StreamError, CallError, R>(
  call: Effect.Effect<Stream.Stream<A, StreamError>, CallError, R>
): Stream.Stream<A, CallError | ApiUnavailable, R> =>
  Stream.unwrap(
    Effect.map(call, (events) =>
      events.pipe(Stream.timeoutOrElse({ duration: silenceLimit, orElse: lost }), Stream.catch(lost))
    )
  )
