import {
  RefoodApi,
  type AggregateVersion,
  type HouseholdRequired,
  type ImageLicense,
  type ImportJobId,
  type ImportProgressView,
  type ImportStage,
  type Locale,
  type PhotoRef,
  type PhotoSearchResult,
  type PhotoSourceName,
  type ServiceCause,
  type RecipeContent,
  type RecipeId,
  type RecipeImage,
  type RecipeRevisionId,
  type RecipeView,
  type RevisionConflict,
  type RevisionEntry,
  type Servings,
  type SignInRequired
} from "@refood/domain"
import { Context, Data, DateTime, Duration, Effect, Layer, Option, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { callTimeout, requestFailures, transportFailures, unavailable } from "../../../api/errors.ts"
import { wholeBodies } from "../../../api/wholeBodies.ts"
import { streamed } from "../../../api/streamed.ts"
import { ApiUnavailable } from "../../../api/WebApi.ts"

export type { PhotoSourceName }

/** A photo with the credit shown beside it. */
export interface RecipePhoto {
  readonly url: string
  readonly thumbnailUrl: string
  readonly license: ImageLicense
  readonly author: Option.Option<string>
  readonly sourceUrl: Option.Option<string>
}

/** A Recipe with the content of its current revision. */
export interface RecipeRecord {
  readonly id: RecipeId
  readonly revisionId: RecipeRevisionId
  readonly version: AggregateVersion
  readonly content: RecipeContent
  readonly photo: Option.Option<RecipePhoto>
}

/** One entry of a Recipe's history, newest first. A purged revision has no content. */
export interface RevisionRecord {
  readonly id: RecipeRevisionId
  readonly number: number
  readonly content: Option.Option<RecipeContent>
  readonly photo: Option.Option<RecipePhoto>
  readonly createdAt: Date
}

export interface PhotoOffer {
  /** Names the photo to its source; the server reads the license and author again from this. */
  readonly ref: PhotoRef
  readonly title: string
  readonly photo: RecipePhoto
}

export interface PhotoSearch {
  readonly offers: readonly PhotoOffer[]
  readonly unavailable: readonly PhotoSourceName[]
  readonly outage?: ServiceCause
  /** Not asked, because they search in English only. */
  readonly englishOnly: readonly PhotoSourceName[]
}

export type PhotoPick =
  | { readonly _tag: "Found"; readonly ref: PhotoOffer["ref"] }
  | { readonly _tag: "Link"; readonly url: string }
  | { readonly _tag: "Upload"; readonly file: Blob }

export type ImportRequest =
  | { readonly _tag: "Page"; readonly url: string }
  | { readonly _tag: "Video"; readonly url: string }
  | { readonly _tag: "Text"; readonly text: string }
  | { readonly _tag: "Photo"; readonly file: Blob }

export interface ImportProgress {
  readonly stage: ImportStage
  /** Set once the job has made its Recipe. */
  readonly recipeId: Option.Option<RecipeId>
}

/** The Recipe or revision is not in the Member's Household. */
export class RecipeGone extends Data.TaggedError("RecipeGone") {}
/** The import job is not in the Member's Household. */
export class ImportGone extends Data.TaggedError("ImportGone") {}
/** Too many imports are already running or waiting. */
export class ImportsBusy extends Data.TaggedError("ImportsBusy") {}
/** The job is not waiting for its servings any more. */
export class ImportMovedOn extends Data.TaggedError("ImportMovedOn") {}
/** The Member asked for more translations than their limit allows for now. */
export class TranslationLimited extends Data.TaggedError("TranslationLimited")<{
  readonly retryAfterSeconds: number
}> {}
export class PhotoRejected extends Data.TaggedError("PhotoRejected")<{
  readonly reason: "unsupported" | "tooLarge" | "unavailable" | "blocked"
  /** Why the photo service did not give the photo, when that is the reason. */
  readonly outage?: ServiceCause
}> {}

export type RecipeFailure = ApiUnavailable | SignInRequired | HouseholdRequired | RecipeGone
export type ImportError = ApiUnavailable | SignInRequired | HouseholdRequired | ImportGone
export type RecipeWriteFailure = RecipeFailure | RevisionConflict

/**
 * What the Recipes tab and Guided Cooking Mode ask of the server. Views reach it through
 * `recipeCalls`; tests supply a fake. Every write names the revision or version it was based on.
 */
export interface RecipeApiShape {
  readonly list: (query: string) => Effect.Effect<readonly RecipeRecord[], RecipeFailure>
  readonly listDeleted: Effect.Effect<readonly RecipeRecord[], RecipeFailure>
  readonly get: (id: RecipeId) => Effect.Effect<RecipeRecord, RecipeFailure>
  readonly create: (content: RecipeContent) => Effect.Effect<RecipeRecord, RecipeFailure>
  readonly revise: (
    id: RecipeId,
    basedOn: RecipeRevisionId,
    content: RecipeContent
  ) => Effect.Effect<RecipeRecord, RecipeWriteFailure>
  readonly remove: (id: RecipeId, version: AggregateVersion) => Effect.Effect<void, RecipeWriteFailure>
  readonly undelete: (id: RecipeId, version: AggregateVersion) => Effect.Effect<RecipeRecord, RecipeWriteFailure>
  readonly history: (id: RecipeId) => Effect.Effect<readonly RevisionRecord[], RecipeFailure>
  readonly restore: (
    id: RecipeId,
    revisionId: RecipeRevisionId,
    basedOn: RecipeRevisionId
  ) => Effect.Effect<RecipeRecord, RecipeWriteFailure>
  /** The revision's text in `locale`, from the server's cache or translated on demand. */
  readonly translate: (
    id: RecipeId,
    revisionId: RecipeRevisionId,
    locale: Locale
  ) => Effect.Effect<RecipeContent, RecipeFailure | TranslationLimited>
  /**
   * Looks for a photo of a Recipe opened without one, as the server allows: the Recipe once it has
   * taken a photo, else none.
   */
  readonly lookForPhoto: (id: RecipeId) => Effect.Effect<Option.Option<RecipeRecord>, RecipeFailure>
  /** Photos for the text the Member typed, or for the Recipe's title when there is none. */
  readonly findPhotos: (id: RecipeId, search: Option.Option<string>) => Effect.Effect<PhotoSearch, RecipeFailure>
  readonly choosePhoto: (
    id: RecipeId,
    basedOn: RecipeRevisionId,
    pick: PhotoPick
  ) => Effect.Effect<RecipeRecord, RecipeWriteFailure | PhotoRejected>
  readonly startImport: (
    request: ImportRequest
  ) => Effect.Effect<ImportJobId, RecipeFailure | ImportsBusy | PhotoRejected>
  /**
   * Reports the job's latest saved stage first and then each later one, and returns after a terminal
   * stage. A dropped connection is opened again a few times before it fails. Interrupting it leaves
   * the job running.
   */
  readonly followImport: (
    id: ImportJobId,
    onProgress: (progress: ImportProgress) => void
  ) => Effect.Effect<void, ImportError>
  /** Answers a job that asks for the number of servings. */
  readonly supplyServings: (
    id: ImportJobId,
    servings: Servings
  ) => Effect.Effect<ImportProgress, ImportError | ImportMovedOn>
  readonly cancelImport: (id: ImportJobId) => Effect.Effect<void, ImportError>
}

const gone = () => Effect.fail(new RecipeGone())
const importGone = () => Effect.fail(new ImportGone())
const photoTimeout = "30 seconds"

/** The server answers within 25 seconds, and goes on looking without the page. */
const lookForPhotoTimeout = "35 seconds"
// A first read in a language waits for the model.
const translationTimeout = "60 seconds"
/** How often in a row a dropped progress stream is opened again, waiting twice as long each time. */
const reconnects = 4

/** Whether a job stops at this stage, so nothing more follows. */
export const isFinalStage = (stage: ImportStage): boolean =>
  stage._tag === "Completed" || stage._tag === "NeedsInput" || stage._tag === "Failed"

export const toPhoto = (image: RecipeImage): RecipePhoto => ({
  url: `/media/${encodeURIComponent(image.mediaId)}`,
  thumbnailUrl: `/media/${encodeURIComponent(image.mediaId)}/thumbnail`,
  license: image.license,
  author: typeof image.author === "string" ? Option.some(image.author) : image.author,
  sourceUrl: typeof image.sourceUrl === "string" ? Option.some(image.sourceUrl) : image.sourceUrl
})

const toRecord = (view: RecipeView): RecipeRecord => ({
  id: view.id,
  revisionId: view.revisionId,
  version: view.version,
  content: view.content,
  photo: Option.map(view.image, toPhoto)
})

const toRevision = (entry: RevisionEntry): RevisionRecord => ({
  id: entry.id,
  number: entry.number,
  content: entry.content,
  photo: Option.map(entry.image, toPhoto),
  createdAt: DateTime.toDateUtc(entry.createdAt)
})

const toProgress = (view: typeof ImportProgressView.Type): ImportProgress => ({
  stage: view.stage,
  recipeId: view.recipeId
})

const toPhotoSearch = (result: PhotoSearchResult): PhotoSearch => ({
  offers: result.candidates.map((candidate) => ({
    ref: candidate.ref,
    title: candidate.title,
    photo: {
      url: candidate.imageUrl,
      thumbnailUrl: candidate.thumbnailUrl,
      license: candidate.credit.license,
      author:
        typeof candidate.credit.author === "string" ? Option.some(candidate.credit.author) : candidate.credit.author,
      sourceUrl: Option.some(candidate.credit.sourceUrl)
    }
  })),
  unavailable: result.unavailable,
  ...(result.outage === undefined ? {} : { outage: result.outage }),
  englishOnly: result.englishOnly
})

export class RecipeApi extends Context.Service<RecipeApi, RecipeApiShape>()("@refood/web/RecipeApi") {
  /**
   * Connects Recipe, revision, translation, photo and import operations to `/api/recipes/*`,
   * `/api/imports/*` and `/media/*` through the `RefoodApi` contract.
   */
  static readonly layer = (baseUrl: string) =>
    Layer.effect(
      RecipeApi,
      Effect.gen(function* () {
        const client = yield* HttpApiClient.make(RefoodApi, { baseUrl, transformClient: wholeBodies })
        const bytesOf = (file: Blob) =>
          Effect.tryPromise({
            try: () => file.arrayBuffer().then((buffer) => new Uint8Array(buffer)),
            catch: (cause) => new ApiUnavailable({ cause })
          })

        /** One connection to the job's events. It fails when it ends before a final stage. */
        const listen = (id: ImportJobId, onProgress: (progress: ImportProgress) => void) =>
          streamed(client.imports.events({ params: { id } }).pipe(Effect.catchTags(requestFailures))).pipe(
            Stream.tap((view) =>
              Effect.sync(() => {
                onProgress(toProgress(view))
              })
            ),
            Stream.takeUntil((view) => isFinalStage(view.stage)),
            Stream.runLast,
            Effect.catchTags({ ImportJobNotFound: importGone }),
            Effect.flatMap((last) =>
              Option.exists(last, (view) => isFinalStage(view.stage))
                ? Effect.void
                : Effect.fail(new ApiUnavailable({ cause: "stream" }))
            )
          )

        /**
         * Listens until a final stage. `attempt` counts the connections in a row that brought nothing
         * new; a new stage starts the count again.
         */
        const follow = (
          id: ImportJobId,
          onProgress: (progress: ImportProgress) => void,
          seen: Option.Option<ImportStage["_tag"]>,
          attempt: number
        ): Effect.Effect<void, ImportError> =>
          Effect.suspend(() => {
            let latest = seen
            return listen(id, (progress) => {
              latest = Option.some(progress.stage._tag)
              onProgress(progress)
            }).pipe(
              Effect.catchTag("ApiUnavailable", (error) => {
                const next = Option.getOrUndefined(latest) === Option.getOrUndefined(seen) ? attempt + 1 : 1
                return next > reconnects
                  ? Effect.fail(error)
                  : Effect.sleep(Duration.seconds(2 ** (next - 1))).pipe(
                      Effect.andThen(follow(id, onProgress, latest, next))
                    )
              })
            )
          })

        return RecipeApi.of({
          list: (query) =>
            client.recipes.list({ query: query.trim() === "" ? {} : { q: query.trim() } }).pipe(
              Effect.map((views) => views.map(toRecord)),
              Effect.timeout(callTimeout),
              Effect.catchTags(transportFailures)
            ),
          listDeleted: client.recipes.listDeleted({ query: {} }).pipe(
            Effect.map((views) => views.map(toRecord)),
            Effect.timeout(callTimeout),
            Effect.catchTags(transportFailures)
          ),
          get: (id) =>
            client.recipes
              .get({ params: { id } })
              .pipe(
                Effect.map(toRecord),
                Effect.timeout(callTimeout),
                Effect.catchTags({ ...transportFailures, RecipeNotFound: gone })
              ),
          lookForPhoto: (id) =>
            client.recipes.lookForPhoto({ params: { id } }).pipe(
              Effect.map(({ recipe }) => Option.map(recipe, toRecord)),
              Effect.timeout(lookForPhotoTimeout),
              Effect.catchTags({ ...transportFailures, RecipeNotFound: gone })
            ),
          create: (content) =>
            client.recipes
              .create({ payload: content })
              .pipe(Effect.map(toRecord), Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
          revise: (id, basedOn, content) =>
            client.recipes
              .revise({ params: { id }, payload: { basedOn, content } })
              .pipe(
                Effect.map(toRecord),
                Effect.timeout(callTimeout),
                Effect.catchTags({ ...transportFailures, RecipeNotFound: gone })
              ),
          remove: (id, version) =>
            client.recipes
              .remove({ params: { id }, query: { version } })
              .pipe(
                Effect.asVoid,
                Effect.timeout(callTimeout),
                Effect.catchTags({ ...transportFailures, RecipeNotFound: gone })
              ),
          undelete: (id, version) =>
            client.recipes
              .undelete({ params: { id }, payload: { version } })
              .pipe(
                Effect.map(toRecord),
                Effect.timeout(callTimeout),
                Effect.catchTags({ ...transportFailures, RecipeNotFound: gone, RevisionPurged: gone })
              ),
          history: (id) =>
            client.recipes.history({ params: { id } }).pipe(
              Effect.map((entries) => entries.map(toRevision)),
              Effect.timeout(callTimeout),
              Effect.catchTags({ ...transportFailures, RecipeNotFound: gone })
            ),
          restore: (id, revisionId, basedOn) =>
            client.recipes.restore({ params: { id }, payload: { revisionId, basedOn } }).pipe(
              Effect.map(toRecord),
              Effect.timeout(callTimeout),
              Effect.catchTags({
                ...transportFailures,
                RecipeNotFound: gone,
                RevisionNotFound: gone,
                RevisionPurged: gone
              })
            ),
          translate: (id, revisionId, locale) =>
            client.recipes.translation({ params: { id, revisionId, locale }, query: {} }).pipe(
              Effect.map((view) => view.content),
              Effect.timeout(translationTimeout),
              Effect.catchTags({
                ...transportFailures,
                RecipeNotFound: gone,
                RevisionNotFound: gone,
                RevisionPurged: gone,
                TranslationFailed: unavailable,
                TranslationRateLimited: (error) =>
                  Effect.fail(new TranslationLimited({ retryAfterSeconds: error.retryAfterSeconds }))
              })
            ),
          findPhotos: (id, search) =>
            client.recipes
              .findPhotos({
                params: { id },
                query: Option.match(search, { onNone: () => ({}), onSome: (q) => ({ q }) })
              })
              .pipe(
                Effect.map(toPhotoSearch),
                Effect.timeout(photoTimeout),
                Effect.catchTags({ ...transportFailures, RecipeNotFound: gone })
              ),
          choosePhoto: (id, basedOn, pick) => {
            if (pick._tag === "Upload") {
              return bytesOf(pick.file).pipe(
                Effect.flatMap((bytes) =>
                  client.recipes.uploadPhoto({ params: { id }, query: { basedOn }, payload: Stream.make(bytes) }).pipe(
                    Effect.map(toRecord),
                    Effect.timeout(photoTimeout),
                    Effect.catchTags({
                      ...transportFailures,
                      RecipeNotFound: gone,
                      ImageUnsupported: () => Effect.fail(new PhotoRejected({ reason: "unsupported" })),
                      ImageTooLarge: () => Effect.fail(new PhotoRejected({ reason: "tooLarge" }))
                    })
                  )
                )
              )
            }
            const photo =
              pick._tag === "Found"
                ? { _tag: "Found" as const, ref: pick.ref }
                : { _tag: "Link" as const, url: pick.url }
            return client.recipes.choosePhoto({ params: { id }, payload: { basedOn, photo } }).pipe(
              Effect.map(toRecord),
              Effect.timeout(photoTimeout),
              Effect.catchTags({
                ...transportFailures,
                RecipeNotFound: gone,
                ImageUnsupported: () => Effect.fail(new PhotoRejected({ reason: "unsupported" })),
                ImageTooLarge: () => Effect.fail(new PhotoRejected({ reason: "tooLarge" })),
                ImageUnavailable: ({ reason }) =>
                  Effect.fail(new PhotoRejected({ reason: reason === "blocked" ? "blocked" : "unavailable" })),
                PhotoNotFound: () => Effect.fail(new PhotoRejected({ reason: "unavailable" })),
                PhotoSourceUnavailable: ({ outage }) =>
                  Effect.fail(new PhotoRejected({ reason: "unavailable", outage }))
              })
            )
          },
          startImport: (request) =>
            request._tag === "Photo"
              ? bytesOf(request.file).pipe(
                  Effect.flatMap((bytes) =>
                    client.imports.startPhoto({ payload: Stream.make(bytes) }).pipe(
                      Effect.map((started) => started.id),
                      Effect.timeout(photoTimeout),
                      Effect.catchTags({
                        ...transportFailures,
                        ImportBusy: () => Effect.fail(new ImportsBusy()),
                        ImageUnsupported: () => Effect.fail(new PhotoRejected({ reason: "unsupported" })),
                        ImageTooLarge: () => Effect.fail(new PhotoRejected({ reason: "tooLarge" }))
                      })
                    )
                  )
                )
              : client.imports.start({ payload: request }).pipe(
                  Effect.map((started) => started.id),
                  Effect.timeout(callTimeout),
                  Effect.catchTags({ ...transportFailures, ImportBusy: () => Effect.fail(new ImportsBusy()) })
                ),
          followImport: (id, onProgress) => follow(id, onProgress, Option.none(), 0),
          supplyServings: (id, servings) =>
            client.imports.supplyServings({ params: { id }, payload: { servings } }).pipe(
              Effect.map(toProgress),
              Effect.timeout(callTimeout),
              Effect.catchTags({
                ...transportFailures,
                ImportJobNotFound: importGone,
                ImportNotWaiting: () => Effect.fail(new ImportMovedOn())
              })
            ),
          cancelImport: (id) =>
            client.imports
              .cancel({ params: { id } })
              .pipe(
                Effect.asVoid,
                Effect.timeout(callTimeout),
                Effect.catchTags({ ...transportFailures, ImportJobNotFound: importGone })
              )
        })
      })
    )

  /** The client over the browser's `fetch`. */
  static readonly live = (baseUrl: string) => RecipeApi.layer(baseUrl).pipe(Layer.provide(FetchHttpClient.layer))
}

const withRecipes = <A, E>(f: (api: RecipeApiShape) => Effect.Effect<A, E>): Effect.Effect<A, E, RecipeApi> =>
  Effect.flatMap(Effect.service(RecipeApi), f)

/** Each operation as an Effect value that needs `RecipeApi`. */
export const recipeCalls = {
  list: (query: string) => withRecipes((api) => api.list(query)),
  listDeleted: withRecipes((api) => api.listDeleted),
  get: (id: RecipeId) => withRecipes((api) => api.get(id)),
  create: (content: RecipeContent) => withRecipes((api) => api.create(content)),
  revise: (id: RecipeId, basedOn: RecipeRevisionId, content: RecipeContent) =>
    withRecipes((api) => api.revise(id, basedOn, content)),
  remove: (id: RecipeId, version: AggregateVersion) => withRecipes((api) => api.remove(id, version)),
  undelete: (id: RecipeId, version: AggregateVersion) => withRecipes((api) => api.undelete(id, version)),
  history: (id: RecipeId) => withRecipes((api) => api.history(id)),
  restore: (id: RecipeId, revisionId: RecipeRevisionId, basedOn: RecipeRevisionId) =>
    withRecipes((api) => api.restore(id, revisionId, basedOn)),
  translate: (id: RecipeId, revisionId: RecipeRevisionId, locale: Locale) =>
    withRecipes((api) => api.translate(id, revisionId, locale)),
  lookForPhoto: (id: RecipeId) => withRecipes((api) => api.lookForPhoto(id)),
  findPhotos: (id: RecipeId, search: Option.Option<string>) => withRecipes((api) => api.findPhotos(id, search)),
  choosePhoto: (id: RecipeId, basedOn: RecipeRevisionId, pick: PhotoPick) =>
    withRecipes((api) => api.choosePhoto(id, basedOn, pick)),
  startImport: (request: ImportRequest) => withRecipes((api) => api.startImport(request)),
  supplyServings: (id: ImportJobId, servings: Servings) => withRecipes((api) => api.supplyServings(id, servings)),
  followImport: (id: ImportJobId, onProgress: (progress: ImportProgress) => void) =>
    withRecipes((api) => api.followImport(id, onProgress)),
  cancelImport: (id: ImportJobId) => withRecipes((api) => api.cancelImport(id))
} as const
