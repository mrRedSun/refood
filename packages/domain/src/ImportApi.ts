import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { HouseholdRequired, ImageTooLarge, ImageUnsupported, SessionAuth } from "./Api.ts"
import { sseKeepAlive } from "./ChatApi.ts"
import { ImportJobId, RecipeId } from "./Ids.ts"
import { Servings } from "./Recipe.ts"
import { ImportStage } from "./Records.ts"

/** No ImportJob of the caller's Household has this id. Another Household's reads the same. */
export class ImportJobNotFound extends Schema.TaggedError<ImportJobNotFound>()(
  "ImportJobNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** Too many import jobs are already running or waiting. */
export class ImportBusy extends Schema.TaggedError<ImportBusy>()("ImportBusy", {}, { httpApiStatus: 429 }) {}

/** The ImportJob is not waiting for its servings: it is still running, has its Recipe, or failed. */
export class ImportNotWaiting extends Schema.TaggedError<ImportNotWaiting>()(
  "ImportNotWaiting",
  {},
  { httpApiStatus: 409 }
) {}

/** Starting a link, video, or pasted-text import over JSON. Photo uploads use `POST /api/imports/photo`. */
export const StartImportPayload = Schema.TaggedUnion({
  Page: { url: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(2048)) },
  Video: { url: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(2048)) },
  Text: { text: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(50_000)) }
})
export type StartImportPayload = typeof StartImportPayload.Type

export const StartedImport = Schema.Struct({ id: ImportJobId })
export type StartedImport = typeof StartedImport.Type

/**
 * The latest saved state of one ImportJob. `recipeId` is set once the job has saved its Recipe. A
 * job the agent started ends `Completed` without one, since the agent saves the draft in its turn.
 */
export const ImportProgressView = Schema.Struct({
  jobId: ImportJobId,
  stage: ImportStage,
  recipeId: Schema.OptionFromNullOr(RecipeId)
})
export type ImportProgressView = typeof ImportProgressView.Type

const importParams = { id: ImportJobId }

/**
 * Recipe imports. A job runs on after the request that started it. `events` streams its progress
 * as server-sent events: the latest saved stage first, then each later one, ending after
 * `Completed`, `NeedsInput` or `Failed`. Closing it leaves the job running; `cancel` stops the job.
 */
export class ImportsGroup extends HttpApiGroup.make("imports")
  .add(
    HttpApiEndpoint.post("start", "/", {
      payload: StartImportPayload,
      success: StartedImport.pipe(HttpApiSchema.status(202)),
      error: [HouseholdRequired, ImportBusy]
    }),
    HttpApiEndpoint.post("startPhoto", "/photo", {
      payload: HttpApiSchema.StreamUint8Array({ contentType: "application/octet-stream" }),
      success: StartedImport.pipe(HttpApiSchema.status(202)),
      error: [HouseholdRequired, ImportBusy, ImageTooLarge, ImageUnsupported]
    }),
    HttpApiEndpoint.get("get", "/:id", {
      params: importParams,
      success: ImportProgressView,
      error: [HouseholdRequired, ImportJobNotFound]
    }),
    HttpApiEndpoint.get("events", "/:id/events", {
      params: importParams,
      success: HttpApiSchema.StreamSse({ data: ImportProgressView, keepAlive: sseKeepAlive }),
      error: [HouseholdRequired, ImportJobNotFound]
    }),
    // Answers `NeedsInput` with `enterServings`: the job saves its Recipe with these servings.
    HttpApiEndpoint.put("supplyServings", "/:id/servings", {
      params: importParams,
      payload: Schema.Struct({ servings: Servings }),
      success: ImportProgressView,
      error: [HouseholdRequired, ImportJobNotFound, ImportNotWaiting]
    }),
    HttpApiEndpoint.post("cancel", "/:id/cancel", {
      params: importParams,
      success: HttpApiSchema.NoContent,
      error: [HouseholdRequired, ImportJobNotFound]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/imports") {}
