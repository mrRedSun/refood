import type {
  AggregateVersion,
  HouseholdRequired,
  ImageLicense,
  ImportJobId,
  ImportStage,
  Locale,
  RecipeContent,
  RecipeId,
  RecipeRevisionId,
  RevisionConflict,
  SignInRequired
} from "@refood/domain"
import { Context, Data, Effect, type Option } from "effect"
import type { ApiUnavailable } from "../../../api/WebApi.ts"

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
  readonly ref:
    { readonly _tag: "Commons"; readonly file: string } | { readonly _tag: "Openverse"; readonly imageId: string }
  readonly title: string
  readonly photo: RecipePhoto
}

export type PhotoSourceName = "wikipedia" | "wikimediaCommons" | "theMealDb" | "openverse"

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
  ) => Effect.Effect<RecipeContent, RecipeFailure>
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

export class RecipeApi extends Context.Service<RecipeApi, RecipeApiShape>()("@refood/web/RecipeApi") {}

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
