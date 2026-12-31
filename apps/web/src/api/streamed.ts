import { Effect, Stream } from "effect"
import { ApiUnavailable } from "./errors.ts"

/**
 * The longest a stream may bring no event before it counts as lost. The server's keep-alive comments
 * are not events, so this is well above any step of a turn or an import.
 */
export const silenceLimit = "3 minutes"

/**
 * How long a call that answers with a stream may take to begin answering. The server's response
 * headers leave with its first write: the first event, or else the first keep-alive after 15 seconds
 * (`sseKeepAlive` in packages/domain). So this is well above that, and `callTimeout` is not.
 */
export const answerLimit = "30 seconds"

const lost = () => Stream.fail(new ApiUnavailable({ cause: "stream" }))
const unanswered = () => Effect.fail(new ApiUnavailable({ cause: "no answer" }))

/**
 * A call that answers with server-sent events, as one stream. An answer that does not begin within
 * `answerLimit`, or a connection that breaks or falls silent after it did, is `ApiUnavailable`; the
 * call's own refusals stay as they are. Interrupting the stream closes the request. Give it the call
 * without a time limit of its own.
 */
export const streamed = <A, StreamError, CallError, R>(
  call: Effect.Effect<Stream.Stream<A, StreamError>, CallError, R>
): Stream.Stream<A, CallError | ApiUnavailable, R> =>
  Stream.unwrap(
    call.pipe(
      Effect.timeoutOrElse({ duration: answerLimit, orElse: unanswered }),
      Effect.map((events) =>
        events.pipe(Stream.timeoutOrElse({ duration: silenceLimit, orElse: lost }), Stream.catch(lost))
      )
    )
  )
