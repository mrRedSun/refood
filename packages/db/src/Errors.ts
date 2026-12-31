import { Schema } from "effect"

/**
 * The aggregate does not exist in the caller's Household. A row in another Household reads the
 * same way, so a caller learns nothing about other Households.
 */
export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  kind: Schema.String
}) {}
