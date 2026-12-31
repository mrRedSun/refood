import {
  FieldText,
  type Locale,
  type RecipeId,
  type RecipeRevisionId,
  RecipeText,
  type TranslatableField,
  textFields
} from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient, type SqlError } from "effect/sql"
import { HouseholdScope } from "./Scope.ts"

/** Which cached translation: a revision of a Recipe, read in a locale, by a translator version. */
export interface TranslationKey {
  readonly recipeId: RecipeId
  readonly revisionId: RecipeRevisionId
  readonly locale: Locale
  readonly translatorVersion: string
}

/**
 * Cached translations of the Household's Recipes, one entry per field. Only revisions of the
 * Household's own live Recipes are read or written; any other key reads as nothing cached and
 * writes nothing. A purged revision's translations are gone with its content.
 */
export class TranslationCache extends Context.Service<
  TranslationCache,
  {
    /** The cached text of those of `fields` that are cached. */
    readonly read: (key: TranslationKey, fields: readonly TranslatableField[]) => Effect.Effect<RecipeText>
    /** Caches the text of the fields it holds. A field already cached keeps its first text. */
    readonly write: (key: TranslationKey, text: RecipeText) => Effect.Effect<void>
    /**
     * Evicts the revision's translations into `locale`, every field and every translator version,
     * so the next read asks the translator again. Returns whether the revision is one of the
     * Household's live Recipes.
     */
    readonly evict: (recipeId: RecipeId, revisionId: RecipeRevisionId, locale: Locale) => Effect.Effect<boolean>
  }
>()("@refood/db/TranslationCache") {}

const Row = Schema.Struct({ field: Schema.String, text: Schema.Unknown })

/** The rows as one `RecipeText`, or nothing cached when they do not parse. */
const toText = (rows: readonly (typeof Row.Type)[]): Effect.Effect<RecipeText> =>
  Schema.decodeUnknownEffect(RecipeText)(Object.fromEntries(rows.map((row) => [row.field, row.text]))).pipe(
    Effect.orElseSucceed((): RecipeText => ({}))
  )

const encodeField = (field: TranslatableField, text: RecipeText) =>
  Option.fromNullishOr(text[field]).pipe(
    Option.map((value) => Schema.encodeUnknownSync(FieldText[field])(value)),
    Option.map((value) => JSON.stringify(value))
  )

/**
 * The cache for one Household. An app that serves many Households builds one per request from the
 * request's `HouseholdScope`; building it only captures the client and the scope.
 */
export const makeTranslationCache = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope

  // As in the Recipe repository, database failures are defects reported at the app's edge.
  const run = <A>(effect: Effect.Effect<A, SqlError.SqlError>) => effect.pipe(Effect.catchTag("SqlError", Effect.die))

  /** The revision, when it belongs to a live Recipe of the Household and still has its content. */
  const ownRevision = (recipeId: RecipeId, revisionId: RecipeRevisionId) => sql`
    SELECT v.id FROM recipe_revisions v JOIN recipes r ON r.id = v.recipe_id
    WHERE v.id = ${revisionId} AND r.id = ${recipeId} AND r.household_id = ${scope.householdId}
      AND r.deleted_at IS NULL AND v.content IS NOT NULL
  `

  const read = Effect.fn("TranslationCache.read")((key: TranslationKey, fields: readonly TranslatableField[]) =>
    run(
      Effect.gen(function* () {
        if (fields.length === 0) {
          return {}
        }
        const rows = yield* sql`
          SELECT t.field, t.text FROM recipe_translations t
          JOIN recipe_revisions v ON v.id = t.revision_id
          JOIN recipes r ON r.id = v.recipe_id
          WHERE t.revision_id = ${key.revisionId} AND r.id = ${key.recipeId}
            AND r.household_id = ${scope.householdId} AND r.deleted_at IS NULL
            AND t.locale = ${key.locale} AND t.translator_version = ${key.translatorVersion}
            AND t.field IN ${sql.in(fields)}
        `
        const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(Row))(rows).pipe(Effect.orElseSucceed(() => []))
        return yield* toText(decoded)
      })
    )
  )

  const write = Effect.fn("TranslationCache.write")((key: TranslationKey, text: RecipeText) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          const owned = yield* ownRevision(key.recipeId, key.revisionId)
          if (owned.length === 0) {
            return
          }
          for (const field of textFields(text)) {
            const encoded = encodeField(field, text)
            if (Option.isSome(encoded)) {
              yield* sql`
                INSERT INTO recipe_translations (revision_id, locale, translator_version, field, text)
                VALUES (${key.revisionId}, ${key.locale}, ${key.translatorVersion}, ${field}, ${encoded.value}::jsonb)
                ON CONFLICT DO NOTHING
              `
            }
          }
        })
      )
    )
  )

  const evict = Effect.fn("TranslationCache.evict")(
    (recipeId: RecipeId, revisionId: RecipeRevisionId, locale: Locale) =>
      run(
        Effect.gen(function* () {
          const owned = yield* ownRevision(recipeId, revisionId)
          if (owned.length === 0) {
            return false
          }
          yield* sql`DELETE FROM recipe_translations WHERE revision_id = ${revisionId} AND locale = ${locale}`
          return true
        })
      )
  )

  return TranslationCache.of({ read, write, evict })
})

export const TranslationCacheLive = Layer.effect(TranslationCache, makeTranslationCache)
