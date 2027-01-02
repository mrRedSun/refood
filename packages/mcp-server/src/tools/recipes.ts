import type { StoredRecipe } from "@refood/db"
import { ChangeContext, NotFound, SuggestionStore } from "@refood/db"
import {
  AggregateVersion,
  applyRecipeText,
  CatalogueRecipe,
  ChatCardId,
  dishOf,
  fittingPhotos,
  linkStepReferences,
  Locale,
  ImageSource,
  imageSourceOf,
  KnownFoods,
  MacroTotal,
  PhotoRef,
  PhotoSourceName,
  RecipeCatalogue,
  RecipeContent,
  RecipeId,
  type RecipeImage,
  RecipeOrigin,
  RecipeRevisionId,
  recipeText,
  RecipeTranslator,
  RecipeView,
  RevisionConflict,
  RevisionEntry,
  servingMacros,
  stepSentence,
  translatableFields,
  TranslationUnavailable
} from "@refood/domain"
import { Effect, Equal, Option, Schema, Struct } from "effect"
import { recipeCard, recipeListCards } from "../Cards.ts"
import { RecipePhotos } from "../RecipePhotos.ts"
import { type CallContext, defineTool, encoded, trusted, untrusted } from "../Tool.ts"

const Limit = Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })))
const Query = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200))

export const stepReferences =
  "A step's text may name an ingredient the step uses as {{n|words}}: n is the position in that step's uses, from 0, and words the ingredient exactly as the sentence needs it, in any case and article. Its amount is never written in the text: readers are shown it from the data, after the words."
/** For a tool that saves content, which also takes a name in place of the position. */
const writingReferences = `${stepReferences} {{ingredient name|words}} is accepted too.`

// Anything passes: the name only helps to find a photo, so it must never refuse a call.
const DishName = Schema.optionalKey(
  Schema.Unknown.annotate({
    description: '{"en": "fried rice", "uk": "смажений рис"}: the short common name, to find a photo'
  })
)

/** The page a photo came from, when it has one: it tells one photo from another. */
const sourcePages = (image: Option.Option<RecipeImage>) =>
  Option.toArray(
    Option.flatMap(image, ({ sourceUrl }) => (typeof sourceUrl === "string" ? Option.some(sourceUrl) : sourceUrl))
  )

/** The most photos one search offers. */
const offered = 6

const PhotoOffers = Schema.Struct({
  /** The revision to base `set_recipe_photo` on. */
  basedOn: RecipeRevisionId,
  offers: Schema.Array(
    Schema.Struct({
      photo: PhotoRef,
      title: Schema.String,
      source: ImageSource.pick(["wikimediaCommons", "openverse", "pixabay"]),
      license: Schema.String,
      author: Schema.NullOr(Schema.String),
      /** The photo's own page, which its credit links to. No image address is handed out. */
      sourceUrl: Schema.String
    })
  ),
  /** The photo sources that did not answer. */
  unavailable: Schema.Array(PhotoSourceName)
})

/**
 * A Recipe as a tool answers it. Of its photo only whether it has one: the credit and the page are
 * a photo source's own words, which would bring outside text into the turn.
 */
const ToolRecipe = Schema.Struct({
  ...RecipeView.mapFields(Struct.omit(["image"])).fields,
  hasPhoto: Schema.Boolean,
  origin: RecipeOrigin
})

const view = (recipe: StoredRecipe): typeof ToolRecipe.Type => ({
  id: recipe.id,
  revisionId: recipe.revisionId,
  revisionNumber: recipe.revisionNumber,
  version: recipe.version,
  content: recipe.content,
  hasPhoto: Option.isSome(recipe.image),
  authorId: recipe.authorId,
  revisedAt: recipe.revisedAt,
  origin: recipe.origin
})

/** One entry of a Recipe's history as a tool answers it, with its photo as `view` gives it. */
const ToolRevision = Schema.Struct({
  ...RevisionEntry.mapFields(Struct.omit(["image"])).fields,
  hasPhoto: Schema.Boolean,
  origin: RecipeOrigin
})

/**
 * Reading Recipes marks the turn only when one of them holds words from outside. Since a Recipe's
 * origin never gets cleaner, its current one covers all its revisions.
 */
const readOut = (origins: readonly RecipeOrigin[]): typeof trusted =>
  origins.includes("outside") ? untrusted : trusted

/** One Recipe as `get_recipe` answers it: with what a serving holds, computed as every screen does. */
const CountedRecipe = Schema.Struct({ ...ToolRecipe.fields, nutritionPerServing: MacroTotal })

export const saveSuggestionToolName = "save_suggestion"

/** What `save_suggestion` answers. */
export const SavedCardResult = Schema.Struct({
  cardId: ChatCardId,
  recipeId: RecipeId,
  revisionId: RecipeRevisionId
})

/** The chef's way to do what the button of a suggestion's card does, in the turn's checkpoint. */
export const saveSuggestionTool = (suggestions: Pick<SuggestionStore["Service"], "save">) =>
  defineTool({
    name: saveSuggestionToolName,
    description:
      "Saves a suggestion of this conversation as a Recipe, exactly as its card shows it, by the card's cardId. The card becomes the saved one. Answers its recipeId.",
    input: Schema.Struct({ cardId: ChatCardId }),
    scopes: ["recipes:write"],
    readOnly: false,
    offeredTo: "chef",
    proposable: true,
    // The card may hold what a marked turn wrote, so such a turn proposes the save.
    risk: "adopt",
    run: ({ cardId }, { change, householdId, memberId, threadId }) =>
      change(
        Effect.flatMap(ChangeContext, ({ checkpoint, origin }) =>
          suggestions.save({ householdId, memberId }, cardId, { thread: threadId, checkpoint, origin })
        )
      ).pipe(
        Effect.flatMap(({ recipe }) =>
          Effect.map(
            encoded(SavedCardResult, { cardId, recipeId: recipe.id, revisionId: recipe.revisionId }),
            // Ids only for the model, so it brings no outside text into the turn.
            (data) => ({
              ...trusted(data),
              changes: [{ kind: "added" as const, dish: recipe.content.title, date: Option.none() }]
            })
          )
        )
      )
  })

const list = ({ repositories }: CallContext, query: Option.Option<string>, limit = 30) =>
  repositories.recipes
    .list({ query, limit })
    .pipe(
      Effect.flatMap((found) =>
        Effect.map(encoded(Schema.Array(ToolRecipe), found.map(view)), (data) =>
          readOut(found.map((recipe) => recipe.origin))(data, ...recipeListCards(found))
        )
      )
    )

/** The tools that list the Household's Recipes. They need no service, so the evaluation runs them too. */
export const recipeListTools = [
  defineTool({
    name: "list_recipes",
    description: `The Household's Recipes, most recently revised first. ${stepReferences}`,
    input: Schema.Struct({ limit: Limit }),
    scopes: ["recipes:read"],
    readOnly: true,
    run: ({ limit }, context) => list(context, Option.none(), limit)
  }),
  defineTool({
    name: "search_recipes",
    description: `Recipes whose title contains the query. ${stepReferences}`,
    input: Schema.Struct({ query: Query, limit: Limit }),
    scopes: ["recipes:read"],
    readOnly: true,
    run: ({ query, limit }, context) => list(context, Option.some(query), limit)
  })
]

/**
 * Recipe tools. A result that carries stored Recipe text is marked untrusted when any of it came
 * from outside (see `RecipeOrigin`).
 */
export const recipeTools = Effect.gen(function* () {
  const catalogue = yield* RecipeCatalogue
  const translator = yield* RecipeTranslator
  const photos = yield* RecipePhotos
  const suggestions = yield* SuggestionStore
  const foods = yield* KnownFoods

  /** The Recipe as the result's data, with its card. */
  const shown = (recipe: StoredRecipe, result: typeof trusted) =>
    Effect.map(encoded(ToolRecipe, view(recipe)), (data) => result(data, recipeCard(recipe)))

  return [
    ...recipeListTools,
    defineTool({
      name: "get_recipe",
      description: `One Recipe with its current content, revision id and version, and nutritionPerServing: one person's figures, as screens show them, never to be multiplied into a total; approximate ones marked, Partial ones a lower bound naming what is not counted. ${stepReferences}`,
      input: Schema.Struct({ id: RecipeId }),
      scopes: ["recipes:read"],
      readOnly: true,
      run: ({ id }, { repositories, householdId }) =>
        Effect.gen(function* () {
          const recipe = yield* repositories.recipes.get(id)
          const known = yield* foods.forLines(recipe.content.ingredients, Option.some(householdId))
          const data = yield* encoded(CountedRecipe, {
            ...view(recipe),
            nutritionPerServing: servingMacros(recipe.content, Option.none(), known)
          })
          return readOut([recipe.origin])(data, recipeCard(recipe))
        })
    }),
    defineTool({
      name: "create_recipe",
      description: `Saves a new Recipe. ${writingReferences}`,
      input: Schema.Struct({
        content: RecipeContent,
        dishName: DishName
      }),
      scopes: ["recipes:write"],
      readOnly: false,
      // The chef writes a new Recipe as a suggestion, and saves that.
      offeredTo: "outside",
      run: ({ content }, { repositories, change }) =>
        change(repositories.recipes.create(linkStepReferences(content, "equal"))).pipe(
          Effect.flatMap((recipe) => shown(recipe, trusted))
        )
    }),
    saveSuggestionTool(suggestions),
    defineTool({
      name: "update_recipe",
      description: `Appends a revision. basedOn is the revisionId you read. ${writingReferences}`,
      input: Schema.Struct({ id: RecipeId, basedOn: RecipeRevisionId, content: RecipeContent }),
      scopes: ["recipes:write"],
      readOnly: false,
      run: ({ id, basedOn, content }, { repositories, change }) =>
        change(repositories.recipes.revise(id, basedOn, linkStepReferences(content, "equal"))).pipe(
          Effect.flatMap((recipe) => shown(recipe, trusted))
        )
    }),
    defineTool({
      name: "find_recipe_photos",
      description:
        "Freely licensed photos that show a saved Recipe's dish, best first, with their credit. query searches by other words; without it the dish is named as dishName does, or by its title. Photos the Recipe has or had are left out, and so are those in without.",
      input: Schema.Struct({
        id: RecipeId,
        query: Schema.optionalKey(Query),
        dishName: DishName,
        without: Schema.optionalKey(
          Schema.Array(PhotoRef)
            .check(Schema.isMaxLength(50))
            .annotate({ description: "photos the Member was offered and does not want" })
        )
      }),
      scopes: ["recipes:read"],
      readOnly: true,
      run: ({ id, query, dishName, without = [] }, { repositories }) =>
        Effect.gen(function* () {
          const recipe = yield* repositories.recipes.get(id)
          const history = yield* repositories.recipes.history(id)
          // The source page tells one photo from another, the current one included.
          const had = new Set([recipe.image, ...history.map((revision) => revision.image)].flatMap(sourcePages))
          const dish = query === undefined ? dishOf(recipe.content.title, dishName) : { title: query }
          const { candidates, unavailable } = yield* photos.search(dish, query === undefined ? "picker" : "words")
          const offers = fittingPhotos(dish, candidates)
            .filter(({ credit, ref }) => !had.has(credit.sourceUrl) && !without.some((seen) => Equal.equals(seen, ref)))
            .slice(0, offered)
            .map(({ credit, ref, title }) => ({
              photo: ref,
              title,
              source: imageSourceOf(ref),
              license: credit.license,
              sourceUrl: credit.sourceUrl,
              author: typeof credit.author === "string" ? credit.author : Option.getOrNull(credit.author)
            }))
          // Titles and authors are the sources' own words.
          return untrusted(yield* encoded(PhotoOffers, { basedOn: recipe.revisionId, offers, unavailable }))
        })
    }),
    defineTool({
      name: "set_recipe_photo",
      description:
        "Makes one offered photo the Recipe's photo, as a new revision that can be undone. basedOn is the current revisionId.",
      input: Schema.Struct({ id: RecipeId, basedOn: RecipeRevisionId, photo: PhotoRef }),
      scopes: ["recipes:write"],
      readOnly: false,
      run: ({ id, basedOn, photo }, { repositories, change, memberId, householdId }) =>
        Effect.gen(function* () {
          const recipe = yield* repositories.recipes.get(id)
          // Refused before anything is downloaded.
          if (recipe.revisionId !== basedOn) {
            yield* Effect.fail(new RevisionConflict({ kind: "Recipe", current: recipe.version }))
          }
          const revised = yield* photos.keep({ memberId, householdId }, photo, (image) =>
            change(repositories.recipes.revise(id, basedOn, recipe.content, Option.some(image)))
          )
          // The result holds ids only, so it brings no outside text into the turn.
          return trusted({ id, revisionId: revised.revisionId }, recipeCard(revised))
        })
    }),
    defineTool({
      name: "delete_recipe",
      description: "Deletes a Recipe. It can be undone from its checkpoint.",
      input: Schema.Struct({ id: RecipeId, version: AggregateVersion }),
      scopes: ["recipes:write"],
      readOnly: false,
      proposable: true,
      risk: "destructive",
      run: ({ id, version }, { repositories, change }) =>
        change(repositories.recipes.remove(id, version)).pipe(Effect.as(trusted({ deleted: id })))
    }),
    defineTool({
      name: "list_recipe_revisions",
      description: `Every revision of a Recipe, oldest first. ${stepReferences}`,
      input: Schema.Struct({ id: RecipeId }),
      scopes: ["recipes:read"],
      readOnly: true,
      run: ({ id }, { repositories }) =>
        Effect.gen(function* () {
          const revisions = yield* repositories.recipes.history(id)
          const data = yield* encoded(
            Schema.Array(ToolRevision),
            revisions.map(({ image, ...revision }) => ({ ...revision, hasPhoto: Option.isSome(image) }))
          )
          return readOut(revisions.map((revision) => revision.origin))(data)
        })
    }),
    defineTool({
      name: "restore_recipe_revision",
      description: `Brings an earlier revision's content back as a new revision. basedOn is the current revisionId. ${stepReferences}`,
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
          return yield* shown(recipe, readOut([recipe.origin]))
        })
    }),
    defineTool({
      name: "translate_recipe",
      description: "The Recipe's text in the other language, to read. Amounts and units stay as they are.",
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
          const steps = content.steps.map((step) => ({ ...step, text: stepSentence(step, locale) }))
          return untrusted(yield* encoded(RecipeContent, { ...content, steps }))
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
