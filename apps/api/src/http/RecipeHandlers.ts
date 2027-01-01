import {
  ChangeContext,
  HouseholdScope,
  makeRecipeRepository,
  type NotFound,
  PhotoLookupStore,
  type RecipeRepository,
  type StoredRecipe
} from "@refood/db"
import {
  CurrentMember,
  diffImage,
  diffRecipe,
  DishPhotos,
  dishOf,
  type PhotoChoice,
  PhotoNotFound,
  PhotoSourceUnavailable,
  PhotoTarget,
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
import { GuardedFetch, imageFetchLimits, PhotoSearch } from "@refood/importer"
import { attachPhoto, type Attribution, fetchFailure, foundPhoto, MediaStore, toPreview } from "@refood/mcp-server"
import { Context, Effect, Fiber, Layer, Match, Option } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder, HttpApiClient } from "effect/http-api"
import { SqlClient } from "effect/sql"
import { MediaAccess } from "../media/MediaAccess.ts"
import { RecipeTranslations, type TranslationRead } from "../RecipeTranslations.ts"
import { ApiSettings } from "../Settings.ts"
import { webClient } from "../TranslationLimiter.ts"
import { householdScope } from "./HouseholdScope.ts"
import { revisionState } from "./Revisions.ts"
import { readUpload } from "./Upload.ts"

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
const asMember = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" })

const notFound = (error: NotFound) => (error.kind === "Recipe" ? Effect.fail(new RecipeNotFound()) : Effect.die(error))

export const view = (recipe: StoredRecipe): RecipeView => ({
  id: recipe.id,
  revisionId: recipe.revisionId,
  revisionNumber: recipe.revisionNumber,
  version: recipe.version,
  content: recipe.content,
  image: recipe.image,
  authorId: recipe.authorId,
  revisedAt: recipe.revisedAt
})

/** Paths of this api on the app's own origin, built from the contract. */
const paths = HttpApiClient.urlBuilder(RefoodApi)

/**
 * A found photo never changes under its reference, and it is no Household's data, so the browser may
 * keep its preview for a day and reopening the sheet downloads nothing again.
 */
const previewHeaders = {
  "cache-control": "private, max-age=86400",
  "cross-origin-resource-policy": "same-origin"
}

/** How long the photo picker waits for a Recipe's English name before it searches by the title alone. */
const englishNameWait = "4 seconds"

/** How long an opened Recipe's page waits for its photo; a lookup still running goes on without it. */
const lookForPhotoWait = "25 seconds"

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
    const background = yield* Effect.scope
    const dishes = yield* DishPhotos
    const lookups = yield* PhotoLookupStore

    /**
     * The English name of a Ukrainian Recipe's title: its kept translation, or one made now as any
     * title's is. None when it is not there in time or cannot be had. A slow translation is left to
     * finish, so that the next search has it.
     */
    const englishName = (read: Omit<TranslationRead, "locale" | "fields">) =>
      translations.read({ ...read, locale: "en", fields: ["title"] }).pipe(
        Effect.map((translated) => Option.some(translated.content.title)),
        Effect.catch(() => Effect.succeed(Option.none<string>())),
        Effect.forkIn(background),
        Effect.flatMap((translating) => Fiber.join(translating).pipe(Effect.timeoutOption(englishNameWait))),
        Effect.map(Option.flatten)
      )

    /** The signed-in Member's Household scope, or `HouseholdRequired` before they have a Household. */
    const scope = Effect.flatMap(Effect.service(CurrentMember), householdScope)

    /** The signed-in Member's repository. */
    const repository = Effect.flatMap(scope, access.forScope)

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
        Found: ({ ref }) => foundPhoto(photos, ref, maxImageBytes)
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
      .handle("findPhotos", ({ params, query }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          const recipe = yield* recipes.get(params.id)
          const { title, locale } = recipe.content
          // A Member's own words are searched as they are.
          const english =
            query.q === undefined && locale === "uk"
              ? yield* englishName({
                  scope: yield* scope,
                  clientId: webClient,
                  recipeId: recipe.id,
                  revisionId: recipe.revisionId,
                  content: recipe.content
                })
              : Option.none<string>()
          const dish =
            query.q === undefined ? dishOf(title, { en: Option.getOrUndefined(english) }) : { title: query.q }
          const { candidates, unavailable, outage, englishOnly } = yield* photos.find(
            dish,
            query.q === undefined ? "picker" : "words"
          )
          return {
            unavailable,
            ...(outage === undefined ? {} : { outage }),
            englishOnly,
            // No source's image address reaches the browser: both are the preview refood serves.
            candidates: candidates.map((candidate) => {
              const preview = paths.recipes.previewPhoto({ query: { ref: candidate.ref } })
              return { ...candidate, thumbnailUrl: preview, imageUrl: preview }
            })
          }
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("lookForPhoto", ({ params }) =>
        Effect.gen(function* () {
          const viewer = yield* scope
          const recipes = yield* access.forScope(viewer)
          const recipe = yield* recipes.get(params.id)
          const nothing = { recipe: Option.none<RecipeView>() }
          if (Option.isSome(recipe.image)) return nothing
          // A Member who removed the photo on purpose does not get one again by itself.
          if ((yield* recipes.history(recipe.id)).some((revision) => Option.isSome(revision.image))) return nothing
          // One waits to be tried again, or the Recipe got nothing today.
          if (yield* lookups.heldFor(viewer, recipe.id)) return nothing
          const { title, locale } = recipe.content
          const english =
            locale === "uk"
              ? yield* englishName({
                  scope: viewer,
                  clientId: webClient,
                  recipeId: recipe.id,
                  revisionId: recipe.revisionId,
                  content: recipe.content
                })
              : Option.none<string>()
          const dish = dishOf(title, { en: Option.getOrUndefined(english) })
          const target = PhotoTarget.cases.Recipe.make({ recipeId: recipe.id, revisionId: recipe.revisionId })
          // Left to finish when the page stops waiting or goes away, so the photo is there next time.
          const looking = yield* Effect.forkIn(
            Effect.flatMap(
              dishes.find(viewer, dish, target),
              Option.match({
                onNone: () => Effect.succeed(false),
                onSome: (photo) => lookups.give(viewer, recipe.id, recipe.revisionId, photo)
              })
            ),
            background
          )
          const given = yield* Fiber.join(looking).pipe(Effect.timeoutOption(lookForPhotoWait))
          if (!Option.getOrElse(given, () => false)) return nothing
          return { recipe: Option.some(view(yield* recipes.get(recipe.id))) }
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("previewPhoto", ({ query }) =>
        Effect.gen(function* () {
          yield* scope
          const found = yield* photos.preview(query.ref, maxImageBytes)
          const bytes = yield* Effect.fromOption(found, () => new PhotoNotFound())
          return HttpServerResponse.uint8Array(yield* toPreview(bytes), {
            contentType: "image/webp",
            headers: previewHeaders
          })
        }).pipe(
          Effect.catchTags({
            SourceUnavailable: ({ outage }) => Effect.fail(new PhotoSourceUnavailable({ outage })),
            FetchRefused: (error) => Effect.fail(fetchFailure(error)),
            FetchTooLarge: (error) => Effect.fail(fetchFailure(error)),
            FetchTimedOut: (error) => Effect.fail(fetchFailure(error)),
            FetchFailed: (error) => Effect.fail(fetchFailure(error))
          })
        )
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
