import { Schema } from "effect"

// Messages between the Food.com catalogue and its worker thread (FoodComCatalogueWorker.ts). Both
// sides check what they receive against these schemas, since a message crosses a thread boundary
// as a structured clone.

/** What the worker is started with. */
export const WorkerData = Schema.Struct({ path: Schema.String })
export type WorkerData = typeof WorkerData.Type

/** A search, answered by `Rows` or `Failed` with the same `id`. */
export const SearchRequest = Schema.Struct({
  id: Schema.Int,
  terms: Schema.String,
  limit: Schema.Number
})
export type SearchRequest = typeof SearchRequest.Type

/** Sent once the file is open and its metadata says it is a ready catalogue. */
export const Ready = Schema.TaggedStruct("Ready", {})

/** Sent instead of `Ready` when the file cannot be used; the worker then exits. */
export const Unusable = Schema.TaggedStruct("Unusable", { reason: Schema.String })

/** The rows a search found, best first, as SQLite returned them. The catalogue parses each one. */
export const Rows = Schema.TaggedStruct("Rows", { id: Schema.Int, rows: Schema.Array(Schema.Unknown) })

/** SQLite failed a search. */
export const Failed = Schema.TaggedStruct("Failed", { id: Schema.Int, reason: Schema.String })

export const WorkerMessage = Schema.Union([Ready, Unusable, Rows, Failed])
export type WorkerMessage = typeof WorkerMessage.Type
