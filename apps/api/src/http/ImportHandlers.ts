import {
  CurrentMember,
  ImageUnsupported,
  ImportBusy,
  type ImportJobId,
  ImportJobNotFound,
  type ImportProgressView,
  ImportSource,
  RefoodApi,
  type StartImportPayload
} from "@refood/domain"
import { defaultImportLimits, photoMediaType } from "@refood/importer"
import { ImportJobs, type ImportStatus, sourceOfUrl } from "@refood/mcp-server"
import { Effect, Match, Option, Stream } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { ApiSettings } from "../Settings.ts"
import { householdScope } from "./HouseholdScope.ts"
import { readUpload } from "./Upload.ts"

/** What to import. A link to a video platform is a video, whichever way the Member shared it. */
const sourceOf = (payload: StartImportPayload): ImportSource =>
  Match.valueTags(payload, {
    Page: ({ url }) => sourceOfUrl(url),
    Video: ({ url }) => ImportSource.cases.Video.make({ url }),
    Text: ({ text }) => ImportSource.cases.Text.make({ text })
  })

const view = (jobId: ImportJobId, status: ImportStatus): ImportProgressView => ({
  jobId,
  stage: status.stage,
  recipeId: status.recipeId
})

const busy = () => Effect.fail(new ImportBusy())
const notFound = () => Effect.fail(new ImportJobNotFound())

/** Imports a Member starts in the app: each saves its Recipe by itself when it finishes. */
export const ImportHandlers = HttpApiBuilder.group(
  RefoodApi,
  "imports",
  Effect.fn(function* (handlers) {
    const jobs = yield* ImportJobs
    const { maxImageBytes } = (yield* ApiSettings).media
    const maxPhotoBytes = Math.min(maxImageBytes, defaultImportLimits.photoBytes)

    const scope = Effect.flatMap(Effect.service(CurrentMember), householdScope)

    return handlers
      .handle("start", ({ payload }) =>
        Effect.gen(function* () {
          return { id: yield* jobs.start(yield* scope, sourceOf(payload), "saveRecipe") }
        }).pipe(Effect.catchTag("ImportJobsBusy", busy))
      )
      .handle("startPhoto", ({ payload }) =>
        Effect.gen(function* () {
          const caller = yield* scope
          const photo = yield* readUpload(payload, maxPhotoBytes)
          if (Option.isNone(photoMediaType(photo))) {
            yield* Effect.fail(new ImageUnsupported())
          }
          return { id: yield* jobs.startPhoto(caller, photo) }
        }).pipe(Effect.catchTag("ImportJobsBusy", busy))
      )
      .handle("get", ({ params }) =>
        Effect.gen(function* () {
          return view(params.id, yield* jobs.status((yield* scope).householdId, params.id))
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("events", ({ params }) =>
        Effect.gen(function* () {
          const { householdId } = yield* scope
          // Read once before the stream starts, so an unknown job is a 404 and not a broken stream.
          yield* jobs.status(householdId, params.id)
          return jobs.updates(householdId, params.id).pipe(
            Stream.map((status) => view(params.id, status)),
            // The purge deleted it in between; there is nothing more to tell.
            Stream.catchTag("NotFound", () => Stream.empty)
          )
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("supplyServings", ({ params, payload }) =>
        Effect.gen(function* () {
          return view(params.id, yield* jobs.supplyServings(yield* scope, params.id, payload.servings))
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("cancel", ({ params }) =>
        Effect.gen(function* () {
          yield* jobs.cancel((yield* scope).householdId, params.id)
          return HttpServerResponse.empty({ status: 204 })
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
  })
)
