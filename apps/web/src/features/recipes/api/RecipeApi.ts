import {
  RefoodApi,
  type AggregateVersion,
  type HouseholdRequired,
  type ImageLicense,
  type ImportJobId,
  type ImportStage,
  type Locale,
  type PhotoRef,
  type PhotoSearchResult,
  type PhotoSourceName,
  type RecipeContent,
  type RecipeId,
  type RecipeImage,
  type RecipeRevisionId,
  type RecipeView,
  type RevisionConflict,
  type RevisionEntry,
  type SignInRequired
} from "@refood/domain"
import { Context, Data, DateTime, Effect, Layer, Option, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiClient } from "effect/http-api"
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

/** The server does not offer this operation yet; see "apps/web" in docs/ARCHITECTURE.md. */
export class NotServedYet extends Data.TaggedError("NotServedYet") {}
/** The Recipe, revision or job is not in the Member's Household. */
export class RecipeGone extends Data.TaggedError("RecipeGone") {}
/** The Member asked for more translations than their limit allows for now. */
export class TranslationLimited extends Data.TaggedError("TranslationLimited")<{
  readonly retryAfterSeconds: number
}> {}
export class PhotoRejected extends Data.TaggedError("PhotoRejected")<{
  readonly reason: "unsupported" | "tooLarge" | "unavailable"
}> {}

export type RecipeFailure = ApiUnavailable | SignInRequired | HouseholdRequired | NotServedYet | RecipeGone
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
  readonly findPhotos: (id: RecipeId) => Effect.Effect<PhotoSearch, RecipeFailure>
  readonly choosePhoto: (
    id: RecipeId,
    basedOn: RecipeRevisionId,
    pick: PhotoPick
  ) => Effect.Effect<RecipeRecord, RecipeWriteFailure | PhotoRejected>
  readonly startImport: (request: ImportRequest) => Effect.Effect<ImportJobId, RecipeFailure>
  /**
   * Reports the job's latest saved stage first and then each later one, and returns after a terminal
   * stage. Calling it again after a lost connection resumes. Interrupting it leaves the job running.
   */
  readonly followImport: (
    id: ImportJobId,
    onProgress: (progress: ImportProgress) => void
  ) => Effect.Effect<void, RecipeFailure>
  readonly cancelImport: (id: ImportJobId) => Effect.Effect<void, RecipeFailure>
}

const unavailable = (cause: unknown) => Effect.fail(new ApiUnavailable({ cause }))
const transportFailures = { HttpClientError: unavailable, SchemaError: unavailable, TimeoutError: unavailable } as const
const gone = () => Effect.fail(new RecipeGone())
const notServed = Effect.suspend(() => Effect.fail(new NotServedYet()))
const callTimeout = "10 seconds"
const photoTimeout = "30 seconds"
// A first read in a language waits for the model.
const translationTimeout = "60 seconds"

const toPhoto = (image: RecipeImage): RecipePhoto => ({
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
  createdAt: DateTime.toDateUtc(entry.createdAt)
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
  unavailable: result.unavailable
})

export class RecipeApi extends Context.Service<RecipeApi, RecipeApiShape>()("@refood/web/RecipeApi") {
  /**
   * Connects Recipe, revision, translation and photo operations to `/api/recipes/*` and `/media/*`
   * through the `RefoodApi` contract. Operations not yet in the contract (`listDeleted`
   * and imports) answer `NotServedYet`.
   */
  static readonly layer = (baseUrl: string) =>
    Layer.effect(
      RecipeApi,
      Effect.gen(function* () {
        const client = yield* HttpApiClient.make(RefoodApi, { baseUrl })
        return RecipeApi.of({
          list: (query) =>
            client.recipes.list({ query: query.trim() === "" ? {} : { q: query.trim() } }).pipe(
              Effect.map((views) => views.map(toRecord)),
              Effect.timeout(callTimeout),
              Effect.catchTags(transportFailures)
            ),
          listDeleted: notServed,
          get: (id) =>
            client.recipes
              .get({ params: { id } })
              .pipe(
                Effect.map(toRecord),
                Effect.timeout(callTimeout),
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
          findPhotos: (id) =>
            client.recipes
              .findPhotos({ params: { id } })
              .pipe(
                Effect.map(toPhotoSearch),
                Effect.timeout(photoTimeout),
                Effect.catchTags({ ...transportFailures, RecipeNotFound: gone })
              ),
          choosePhoto: (id, basedOn, pick) => {
            if (pick._tag === "Upload") {
              return Effect.tryPromise({
                try: () => pick.file.arrayBuffer().then((buffer) => new Uint8Array(buffer)),
                catch: (cause) => new ApiUnavailable({ cause })
              }).pipe(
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
                ImageUnavailable: () => Effect.fail(new PhotoRejected({ reason: "unavailable" })),
                PhotoNotFound: () => Effect.fail(new PhotoRejected({ reason: "unavailable" })),
                PhotoSourceUnavailable: () => Effect.fail(new PhotoRejected({ reason: "unavailable" }))
              })
            )
          },
          startImport: () => notServed,
          followImport: () => notServed,
          cancelImport: () => notServed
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
  findPhotos: (id: RecipeId) => withRecipes((api) => api.findPhotos(id)),
  choosePhoto: (id: RecipeId, basedOn: RecipeRevisionId, pick: PhotoPick) =>
    withRecipes((api) => api.choosePhoto(id, basedOn, pick)),
  startImport: (request: ImportRequest) => withRecipes((api) => api.startImport(request)),
  followImport: (id: ImportJobId, onProgress: (progress: ImportProgress) => void) =>
    withRecipes((api) => api.followImport(id, onProgress)),
  cancelImport: (id: ImportJobId) => withRecipes((api) => api.cancelImport(id))
} as const
