import { Schema } from "effect"

/** A language a Member can read refood in. */
export const Locale = Schema.Literals(["en", "uk"])

export type Locale = typeof Locale.Type
