import { Data, Effect } from "effect"

/**
 * The api could not be reached or answered something the contract does not describe: offline, a
 * proxy error, a response that does not parse. The Member can try again.
 */
export class ApiUnavailable extends Data.TaggedError("ApiUnavailable")<{ readonly cause: unknown }> {}

const unavailable = (cause: unknown) => Effect.fail(new ApiUnavailable({ cause }))

export const transportFailures = { HttpClientError: unavailable, SchemaError: unavailable } as const
