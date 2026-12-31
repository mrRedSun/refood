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
  diffRecipe,
  RecipeNotFound,
  RefoodApi,
  type RecipeView,
  RevisionNotFound,
  RevisionPurged,
  translatableFields
} from "@refood/domain"
import { Context, Effect, Layer, Option } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { SqlClient } from "effect/sql"
import { RecipeTranslations } from "../RecipeTranslations.ts"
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
  authorId: recipe.authorId,
  revisedAt: recipe.revisedAt
})

export const RecipeHandlers = HttpApiBuilder.group(
  RefoodApi,
  "recipes",
  Effect.fn(function* (handlers) {
    const access = yield* RecipeAccess
    const translations = yield* RecipeTranslations

    /** The signed-in Member's Household scope, or `HouseholdRequired` before they have a Household. */
    const scope = Effect.flatMap(Effect.service(CurrentMember), householdScope)

    /** The signed-in Member's repository. */
    const repository = Effect.flatMap(scope, access.forScope)

    /** One revision of a Recipe with its content, or why it cannot be read. */
    const revisionContent = (recipes: RecipeRepository["Service"], id: StoredRecipe["id"], revisionId: string) =>
      Effect.gen(function* () {
        const history = yield* recipes.history(id)
        const entry = yield* Effect.fromOption(
          Option.fromNullishOr(history.find((revision) => revision.id === revisionId)),
          () => new RevisionNotFound()
        )
        return yield* Effect.fromOption(entry.content, () => new RevisionPurged())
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
        }).pipe(Effect.catchTag("NotFound", notFound))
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
          const before = yield* revisionContent(recipes, params.id, query.from)
          const after = yield* revisionContent(recipes, params.id, query.to)
          return diffRecipe(before, after)
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
      .handle("translation", ({ params, query }) =>
        Effect.gen(function* () {
          const recipes = yield* repository
          const content = yield* revisionContent(recipes, params.id, params.revisionId)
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
          const content = yield* revisionContent(recipes, params.id, payload.revisionId)
          return view(yield* asMember(recipes.revise(params.id, payload.basedOn, content)))
        }).pipe(Effect.catchTag("NotFound", notFound))
      )
  })
)
