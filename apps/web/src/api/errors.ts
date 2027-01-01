import { Data, Effect } from "effect"

/**
 * The api could not be reached or answered something the contract does not describe: offline, a
 * proxy error, a response that does not parse. The Member can try again.
 */
export class ApiUnavailable extends Data.TaggedError("ApiUnavailable")<{ readonly cause: unknown }> {}

export const unavailable = (cause: unknown) => Effect.fail(new ApiUnavailable({ cause }))

/** What a request itself can fail with, apart from the contract's refusals. */
export const requestFailures = {
  HttpClientError: unavailable,
  SchemaError: unavailable
} as const

/** `requestFailures`, and the call's time limit running out. */
export const transportFailures = { ...requestFailures, TimeoutError: unavailable } as const

/** No call waits longer than this. On expiry the request is aborted and reads as `ApiUnavailable`. */
export const callTimeout = "10 seconds"
/** For calls the api answers only after it has been to Silpo. */
export const silpoTimeout = "60 seconds"
/** For calls the api answers only after the chef, a model, has thought about them. */
export const chefTimeout = "90 seconds"
