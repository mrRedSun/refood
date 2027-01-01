import { ChangeContext } from "@refood/db"
import { Effect, Option } from "effect"

/**
 * A write that joins no AgentCheckpoint, for the evaluation, which keeps its Household in memory.
 * It writes as the chef.
 */
export const unrecorded = <A, E>(effect: Effect.Effect<A, E, ChangeContext>): Effect.Effect<A, E> =>
  Effect.provideService(effect, ChangeContext, { checkpoint: Option.none(), origin: "chef" })
