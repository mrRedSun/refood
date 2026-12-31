import { Schema } from "effect"
import { AggregateKind } from "./Checkpoint.ts"
import { AggregateVersion } from "./Version.ts"

/**
 * A write was based on a version or revision that is no longer current. Crosses HTTP and MCP; a
 * model or a Member can act on it by reading the aggregate again, at `current`, and retrying.
 */
export class RevisionConflict extends Schema.TaggedError<RevisionConflict>()(
  "RevisionConflict",
  { kind: AggregateKind, current: AggregateVersion },
  { httpApiStatus: 409 }
) {}
