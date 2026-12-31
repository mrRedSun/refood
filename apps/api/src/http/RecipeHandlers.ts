import {
  ChangeContext,
  HouseholdScope,
  makeRecipeRepository,
  type NotFound,
  type RecipeRepository,
  type StoredRecipe
} from "@refood/db"
import {
  CurrentMember,
  diffImage,
  diffRecipe,
  ImageTooLarge,
  ImageUnavailable,
  ImageUnsupported,
  type PhotoChoice,
  type PhotoCredit,
  PhotoNotFound,
  type PhotoRef,
  PhotoSourceUnavailable,
  type RecipeId,
  type RecipeRevisionId,
  RevisionConflict,
  RecipeNotFound,
  RefoodApi,
  type RecipeView,
  RevisionNotFound,
  RevisionPurged,
  translatableFields
} from "@refood/domain"
import { type FetchError, GuardedFetch, imageFetchLimits, PhotoSearch } from "@refood/importer"
import { Context, Effect, Layer, Match, Option, Stream } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { SqlClient } from "effect/sql"
import { attachPhoto, type Attribution } from "../media/Attach.ts"
import { MediaAccess } from "../media/MediaAccess.ts"
import { MediaStore } from "../media/MediaStore.ts"
import { RecipeTranslations } from "../RecipeTranslations.ts"
import { ApiSettings } from "../Settings.ts"
import { webClient } from "../TranslationLimiter.ts"
import { householdScope } from "./HouseholdScope.ts"

/**
 * Hands out a `RecipeRepository` for one request's Household. The repository captures its
 * `HouseholdScope` when it is made, so each request gets its own, built from the signed-in Member.
 */
export class RecipeAccess extends Context.Service<
  RecipeAccess,
  { readonly forScope: (scope: HouseholdScope["Service"]) => Effect.Effect<RecipeRepository["Service"]> }
>()("@refood/api/RecipeAccess") {
  static readonly layer = Layer.effect(
    RecipeAccess,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return RecipeAccess.of({
        forScope: (scope) =>
          makeRecipeRepository.pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(HouseholdScope, scope)
          )
      })
    })
  )
}

/** A Member's own edit in the app: authored by them, recorded in no agent checkpoint. */
const asMember = Effect.provideService(ChangeContext, { checkpoint: Option.none() })

const notFound = (error: NotFound) => (error.kind === "Recipe" ? Effect.fail(new RecipeNotFound()) : Effect.die(error))

const view = (recipe: StoredRecipe): RecipeView => ({
  id: recipe.id,
  revisionId: recipe.revisionId,
  revisionNumber: recipe.revisionNumber,
  version: recipe.version,
  content: recipe.content,
  image: recipe.image,
  authorId: recipe.authorId,
  revisedAt: recipe.revisedAt
})

/** Why a download failed, in the terms the api answers with. */
const fetchFailure = (error: FetchError) =>
  Match.valueTags(error, {
    FetchRefused: (refused) =>
      refused.reason === "contentType" ? new ImageUnsupported() : new ImageUnavailable({ reason: "refused" }),
    FetchTooLarge: () => new ImageTooLarge(),
    FetchTimedOut: () => new ImageUnavailable({ reason: "timedOut" }),
    FetchFailed: () => new ImageUnavailable({ reason: "unreachable" })
  })

/** The stored credit of a found photo. */
const foundAttribution = (ref: PhotoRef, credit: PhotoCredit): Attribution => {
  const source = ref._tag === "Commons" ? "wikimediaCommons" : "openverse"
  switch (credit.license) {
    case "CC0":
    case "PD":
      return { source, license: credit.license, sourceUrl: Option.some(credit.sourceUrl), author: credit.author }
    case "CC-BY":
    case "CC-BY-SA":
      return { source, license: credit.license, sourceUrl: credit.sourceUrl, author: credit.author }
  }
}

/** Reads an uploaded body, stopping as soon as it passes the limit. */
const readUpload = <E>(body: Stream.Stream<Uint8Array, E>, maxBytes: number) =>
  body.pipe(
    Stream.mapError((cause) => ({ _tag: "UploadInterrupted" as const, cause })),
    Stream.runFoldEffect(
      () => ({ size: 0, chunks: new Array<Uint8Array>() }),
      (read, chunk) => {
        const size = read.size + chunk.length
        if (size > maxBytes) {
          return Effect.fail(new ImageTooLarge())
        }
        read.chunks.push(chunk)
        return Effect.succeed({ size, chunks: read.chunks })
      }
    ),
    // A body that breaks off mid-way leaves nobody to answer.
    Effect.catchTag("UploadInterrupted", Effect.die),
    Effect.map((read) => new Uint8Array(Buffer.concat(read.chunks)))
  )

export const RecipeHandlers = HttpApiBuilder.group(
  RefoodApi,
  "recipes",
  Effect.fn(function* (handlers) {
    const access = yield* RecipeAccess
    const translations = yield* RecipeTranslations
    const media = yield* MediaAccess
    const store = yield* MediaStore
    const photos = yield* PhotoSearch
    const fetcher = yield* GuardedFetch
    const { maxImageBytes } = (yield* ApiSettings).media

    /** The signed-in Member's Household scope, or `HouseholdRequired` before they have a Household. */
    const scope = Effect.flatMap(Effect.service(CurrentMember), householdScope)

    /** The signed-in Member's repository. */
    const repository = Effect.flatMap(scope, access.forScope)

    /** One revision of a Recipe with its content and photo, or why it cannot be read. */
    const revisionState = (recipes: RecipeRepository["Service"], id: RecipeId, revisionId: string) =>
      Effect.gen(function* () {
        const history = yield* recipes.history(id)
        const entry = yield* Effect.fromOption(
          Option.fromNullishOr(history.find((revision) => revision.id === revisionId)),
          () => new RevisionNotFound()
        )
        const content = yield* Effect.fromOption(entry.content, () => new RevisionPurged())
        return { content, image: entry.image }
      })

    /**
     * Gets an image and makes it the Recipe's photo, as a new RecipeRevision. A stale `basedOn` is
     * refused before anything is downloaded or read.
     */
    const picture = <E, R>(
      id: RecipeId,
      basedOn: RecipeRevisionId,
      image: Effect.Effect<{ readonly bytes: Uint8Array; readonly attribution: Attribution }, E, R>
    ) =>
      Effect.gen(function* () {
        const scope = yield* householdScope(yield* CurrentMember)
        const recipes = yield* access.forScope(scope)
        const recipe = yield* recipes.get(id)
        if (recipe.revisionId !== basedOn) {
          yield* Effect.fail(new RevisionConflict({ kind: "Recipe", current: recipe.version }))
        }
        const { attribution, bytes } = yield* image
        const records = yield* media.forScope(scope)
        return view(
          yield* attachPhoto({
            store,
            records,
            householdId: scope.householdId,
            bytes,
            attribution,
            revise: (photo) => asMember(recipes.revise(id, basedOn, recipe.content, Option.some(photo)))
          })
        )
      })

    /** The bytes and credit of the photo a Member chose. */
    const chosen = (choice: typeof PhotoChoice.Type) =>
      Match.valueTags(choice, {
        Link: ({ url }) =>
          fetcher.get(url, imageFetchLimits(maxImageBytes)).pipe(
            Effect.mapError(fetchFailure),
            Effect.map((fetched) => ({
              bytes: fetched.body,
              attribution: {
                source: "link" as const,
                license: "uploaded" as const,
                sourceUrl: Option.some(url),
                author: Option.none()
              }
            }))
          ),
        Found: ({ ref }) =>
          Effect.gen(function* () {
            const found = yield* photos.resolve(ref)
            const candidate = yield* Effect.fromOption(found, () => new PhotoNotFound())
            const bytes = yield* photos.download(candidate, maxImageBytes).pipe(
              Effect.catchTag("ForeignMediaHost", () => Effect.fail(new ImageUnavailable({ reason: "refused" }))),
              Effect.catchTags({
                FetchRefused: (error) => Effect.fail(fetchFailure(error)),
                FetchTooLarge: (error) => Effect.fail(fetchFailure(error)),
                FetchTimedOut: (error) => Effect.fail(fetchFailure(error)),
                FetchFailed: (error) => Effect.fail(fetchFailure(error))
              })
            )
            return { bytes, attribution: foundAttribution(ref, candidate.credit) }
          }).pipe(Effect.catchTag("SourceUnavailable", () => Effect.fail(new PhotoSourceUnavailable())))
      })

    return handlers
      .handle("list", ({ query }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          const found = yield* recipes.list({
            query: Option.filter(Option.fromNullishOr(query.q), (text) => text.length > 0),
            limit: query.limit ?? 50
          })
          return found.map(view)
        })
      )
      .handle("listDeleted", ({ query }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          const found = yield* recipes.listDeleted({ limit: query.limit ?? 50 })
          return found.map(view)
        })
      )
      .handle("create", ({ payload }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          return view(yield* asMember(recipes.create(payload)))
        })
      )
      .handle("get", ({ params }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          return view(yield* recipes.get(params.id))
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("revise", ({ params, payload }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          return view(yield* asMember(recipes.revise(params.id, payload.basedOn, payload.content)))
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("remove", ({ params, query }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          yield* asMember(recipes.remove(params.id, query.version))
          return HttpServerResponse.empty({ status: 204 })
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("undelete", ({ params, payload }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          return view(yield* asMember(recipes.undelete(params.id, payload.version)))
        }).pipe(
          Effect.catchTag("NotFound", (error): Effect.Effect<never, RecipeNotFound | RevisionPurged> =>
            // A Recipe deleted long enough ago that the purge job cleared its content.
            error.kind === "RecipeRevision" ? Effect.fail(new RevisionPurged()) : notFound(error)
          )
        )
      )
      .handle("history", ({ params }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          return yield* recipes.history(params.id)
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("diff", ({ params, query }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          const before = yield* revisionState(recipes, params.id, query.from)
          const after = yield* revisionState(recipes, params.id, query.to)
          return [...diffRecipe(before.content, after.content), ...diffImage(before.image, after.image)]
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("translation", ({ params, query }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          const { content } = yield* revisionState(recipes, params.id, params.revisionId)
          return yield* translations.read({
            scope: yield* scope,
            clientId: webClient,
            recipeId: params.id,
            revisionId: params.revisionId,
            content,
            locale: params.locale,
            fields: query.fields ?? translatableFields
          })
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("evictTranslation", ({ params }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          // Reading the history first answers another Household's Recipe as RecipeNotFound.
          yield* recipes.history(params.id)
          const evicted = yield* translations.evict(yield* scope, params.id, params.revisionId, params.locale)
          if (!evicted) {
            yield* Effect.fail(new RevisionNotFound())
          }
          return HttpServerResponse.empty({ status: 204 })
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("restore", ({ params, payload }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          const { content, image } = yield* revisionState(recipes, params.id, payload.revisionId)
          return view(yield* asMember(recipes.revise(params.id, payload.basedOn, content, image)))
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("findPhotos", ({ params }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          const recipe = yield* recipes.get(params.id)
          return yield* photos.find(recipe.content.title)
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("choosePhoto", ({ params, payload }) =>
        picture(params.id, payload.basedOn, chosen(payload.photo)).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("uploadPhoto", ({ params, query, payload }) =>
        picture(
          params.id,
          query.basedOn,
          Effect.map(readUpload(payload, maxImageBytes), (bytes) => ({
            bytes,
            attribution: {
              source: "upload" as const,
              license: "uploaded" as const,
              sourceUrl: Option.none(),
              author: Option.none()
            }
          }))
        ).pipe(Effect.catchTag("NotFound", notFound))
      )
  })
)
