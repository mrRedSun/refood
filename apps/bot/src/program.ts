import { Effect } from "effect"

/** The bot's top-level program. It only announces itself until its ticket composes real layers. */
export const program = Effect.logInfo("refood bot scaffold started").pipe(Effect.as("started"))
