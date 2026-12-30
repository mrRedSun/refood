import { Schema } from "effect"
import { AggregateVersion } from "./Version.ts"

/**
 * A write was based on a version that is no longer current. Crosses HTTP and MCP, and its message
 * lets a model or a Member re-read and try again.
 */
export class RevisionConflict extends Schema.TaggedError<RevisionConflict>()("RevisionConflict", {
  expected: AggregateVersion,
  actual: AggregateVersion
}) {}
