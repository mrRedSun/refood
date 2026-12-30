import { Effect } from "effect"

/** The api's top-level program. It only announces itself until its ticket composes real layers. */
export const program = Effect.logInfo("refood api scaffold started").pipe(Effect.as("started"))
