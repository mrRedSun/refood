import { Schema } from "effect"

/**
 * The aggregate does not exist in the caller's Household. A row in another Household reads the
 * same way, so a caller learns nothing about other Households.
 */
export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  kind: Schema.String
}) {}

/** The Household already has one of these where only one may exist, such as a plan for a given week. */
export class AlreadyExists extends Schema.TaggedError<AlreadyExists>()("AlreadyExists", {
  kind: Schema.String
}) {}

/** The checkpoint closed more than the undo window ago, so it can no longer be undone. */
export class UndoWindowPassed extends Schema.TaggedError<UndoWindowPassed>()("UndoWindowPassed", {}) {}
