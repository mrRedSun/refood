import type { StoredRecipe } from "@refood/db"
import { NotFound } from "@refood/db"
import {
  AggregateVersion,
  applyRecipeText,
  CatalogueRecipe,
  Locale,
  RecipeCatalogue,
  RecipeContent,
  RecipeId,
  RecipeRevisionId,
  recipeText,
  RecipeTranslator,
  RecipeView,
  RevisionEntry,
  translatableFields,
  TranslationUnavailable
} from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { recipeCard, recipeListCards } from "../Cards.ts"
import { type CallContext, defineTool, encoded, trusted, untrusted } from "../Tool.ts"

const Limit = Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })))
const Query = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200))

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

/**
 * Recipe tools. A Recipe does not record whether it was imported, so every result that carries
 * stored Recipe text is marked untrusted.
 */
export const recipeTools = Effect.gen(function* () {
  const catalogue = yield* RecipeCatalogue
  const translator = yield* RecipeTranslator

  const list = ({ repositories }: CallContext, query: Option.Option<string>, limit = 30) =>
    repositories.recipes
      .list({ query, limit })
      .pipe(
        Effect.flatMap((found) =>
          Effect.map(encoded(Schema.Array(RecipeView), found.map(view)), (data) =>
            untrusted(data, ...recipeListCards(found))
          )
        )
      )

  /** The Recipe as the result's data, with its card. */
  const shown = (recipe: StoredRecipe, result: typeof trusted) =>
    Effect.map(encoded(RecipeView, view(recipe)), (data) => result(data, recipeCard(recipe)))

  return [
    defineTool({
      name: "list_recipes",
      description: "The Household's Recipes, most recently revised first.",
      input: Schema.Struct({ limit: Limit }),
      scopes: ["recipes:read"],
      readOnly: true,
      run: ({ limit }, context) => list(context, Option.none(), limit)
    }),
    defineTool({
      name: "search_recipes",
      description: "Recipes whose title contains the query.",
      input: Schema.Struct({ query: Query, limit: Limit }),
      scopes: ["recipes:read"],
      readOnly: true,
      run: ({ query, limit }, context) => list(context, Option.some(query), limit)
    }),
    defineTool({
      name: "get_recipe",
      description: "One Recipe with its current content, revision id and version.",
      input: Schema.Struct({ id: RecipeId }),
      scopes: ["recipes:read"],
      readOnly: true,
      run: ({ id }, { repositories }) =>
        repositories.recipes.get(id).pipe(Effect.flatMap((recipe) => shown(recipe, untrusted)))
    }),
    defineTool({
      name: "create_recipe",
      description: "Saves a new Recipe.",
      input: Schema.Struct({
        content: RecipeContent,
        // Anything passes: the name only helps to find a photo, so it must never refuse a Recipe.
        dishName: Schema.optionalKey(
          Schema.Unknown.annotate({
            description: '{"en": "fried rice", "uk": "смажений рис"}: the short common name, to find a photo'
          })
        )
      }),
      scopes: ["recipes:write"],
      readOnly: false,
      run: ({ content }, { repositories, change }) =>
        change(repositories.recipes.create(content)).pipe(Effect.flatMap((recipe) => shown(recipe, trusted)))
    }),
    defineTool({
      name: "update_recipe",
      description: "Appends a revision. basedOn is the revisionId you read.",
      input: Schema.Struct({ id: RecipeId, basedOn: RecipeRevisionId, content: RecipeContent }),
      scopes: ["recipes:write"],
      readOnly: false,
      run: ({ id, basedOn, content }, { repositories, change }) =>
        change(repositories.recipes.revise(id, basedOn, content)).pipe(
          Effect.flatMap((recipe) => shown(recipe, trusted))
        )
    }),
    defineTool({
      name: "delete_recipe",
      description: "Deletes a Recipe. It can be undone from its checkpoint.",
      input: Schema.Struct({ id: RecipeId, version: AggregateVersion }),
      scopes: ["recipes:write"],
      readOnly: false,
      risk: "destructive",
      run: ({ id, version }, { repositories, change }) =>
        change(repositories.recipes.remove(id, version)).pipe(Effect.as(trusted({ deleted: id })))
    }),
    defineTool({
      name: "list_recipe_revisions",
      description: "Every revision of a Recipe, oldest first.",
      input: Schema.Struct({ id: RecipeId }),
      scopes: ["recipes:read"],
      readOnly: true,
      run: ({ id }, { repositories }) =>
        repositories.recipes.history(id).pipe(
          Effect.flatMap((revisions) => encoded(Schema.Array(RevisionEntry), revisions)),
          Effect.map(untrusted)
        )
    }),
    defineTool({
      name: "restore_recipe_revision",
      description: "Brings an earlier revision's content back as a new revision. basedOn is the current revisionId.",
      input: Schema.Struct({ id: RecipeId, revisionId: RecipeRevisionId, basedOn: RecipeRevisionId }),
      scopes: ["recipes:write"],
      readOnly: false,
      run: ({ id, revisionId, basedOn }, { repositories, change }) =>
        Effect.gen(function* () {
          const history = yield* repositories.recipes.history(id)
          const notFound = () => new NotFound({ kind: "RecipeRevision" })
          const entry = yield* Effect.fromOption(
            Option.fromNullishOr(history.find((revision) => revision.id === revisionId)),
            notFound
          )
          const content = yield* Effect.fromOption(entry.content, notFound)
          const recipe = yield* change(repositories.recipes.revise(id, basedOn, content, entry.image))
          return yield* shown(recipe, untrusted)
        })
    }),
    defineTool({
      name: "translate_recipe",
      description: "The Recipe's text in the other language. Amounts and units stay as they are.",
      input: Schema.Struct({ id: RecipeId, locale: Locale }),
      scopes: ["recipes:read"],
      readOnly: true,
      run: ({ id, locale }, { repositories }) =>
        Effect.gen(function* () {
          const recipe = yield* repositories.recipes.get(id)
          const content =
            recipe.content.locale === locale
              ? recipe.content
              : yield* translator
                  .translate({
                    revisionId: recipe.revisionId,
                    from: recipe.content.locale,
                    to: locale,
                    text: recipeText(recipe.content, translatableFields)
                  })
                  .pipe(
                    Effect.flatMap((translated) =>
                      Effect.fromOption(
                        applyRecipeText(recipe.content, translated),
                        () => new TranslationUnavailable({ cause: "translated shape mismatch" })
                      )
                    )
                  )
          return untrusted(yield* encoded(RecipeContent, content))
        })
    }),
    defineTool({
      name: "search_foodcom_reference",
      description: "Reference recipes from the Food.com catalogue (English terms; no amounts).",
      input: Schema.Struct({
        query: Query,
        limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })))
      }),
      scopes: ["recipes:read"],
      readOnly: true,
      run: ({ query, limit }) =>
        catalogue.search(query, limit ?? 5).pipe(
          Effect.flatMap((found) => encoded(Schema.Array(CatalogueRecipe), found)),
          Effect.map(untrusted)
        )
    })
  ]
})
