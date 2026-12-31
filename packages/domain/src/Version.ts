import { Schema } from "effect"

/**
 * The version of an aggregate that an AgentCheckpoint can touch. Every write supplies the version it
 * was based on, and a stale one is a conflict (docs/ARCHITECTURE.md, "Revisions, checkpoints and undo").
 */
export const AggregateVersion = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
  Schema.brand("AggregateVersion")
)
export type AggregateVersion = typeof AggregateVersion.Type

/** The version an aggregate has before its first write. */
export const initialVersion: AggregateVersion = AggregateVersion.make(0)

/** The version a successful write produces from the one it was based on. */
export const nextVersion = (version: AggregateVersion): AggregateVersion => AggregateVersion.make(version + 1)
