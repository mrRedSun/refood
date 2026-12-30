import { Context, type Effect, type Option, Schema } from "effect"
import type { ChatThreadId, MemberId, RecipeRevisionId, SilpoConnectionId } from "./Ids.ts"
import type { Locale } from "./Locale.ts"
import type { RecipeContent } from "./Recipe.ts"
import { type ChatThread, SilpoConnection } from "./Records.ts"

// Ports: services that a package uses without importing the package that owns the I/O. Each is
// implemented elsewhere and joined at an app's entry point (docs/ARCHITECTURE.md, "Import matrix").

/** A recipe from the read-only Food.com catalogue. It has ingredient names and a method, never amounts. */
export const CatalogueRecipe = Schema.Struct({
  id: Schema.Int,
  title: Schema.NonEmptyString,
  ingredients: Schema.Array(Schema.NonEmptyString),
  steps: Schema.Array(Schema.String)
})
export type CatalogueRecipe = typeof CatalogueRecipe.Type

export class CatalogueUnavailable extends Schema.TaggedError<CatalogueUnavailable>()("CatalogueUnavailable", {
  cause: Schema.Defect()
}) {}

/**
 * Similar recipes for grounding an import. The index is English with Porter stemming, so `terms`
 * are English; `limit` is at most 10.
 */
export class RecipeCatalogue extends Context.Service<
  RecipeCatalogue,
  {
    readonly search: (terms: string, limit: number) => Effect.Effect<readonly CatalogueRecipe[], CatalogueUnavailable>
  }
>()("@refood/domain/RecipeCatalogue") {}

/**
 * Silpo tokens as stored: ciphertext only, bound to the connection id as associated data and
 * labelled with the key that encrypted it. Only `packages/silpo` can decrypt it.
 */
export const EncryptedSilpoTokens = Schema.Struct({
  keyId: Schema.NonEmptyString,
  ciphertext: Schema.NonEmptyString
})
export type EncryptedSilpoTokens = typeof EncryptedSilpoTokens.Type

export const StoredSilpoConnection = Schema.Struct({
  connection: SilpoConnection,
  tokens: EncryptedSilpoTokens
})
export type StoredSilpoConnection = typeof StoredSilpoConnection.Type

export class SilpoStoreUnavailable extends Schema.TaggedError<SilpoStoreUnavailable>()("SilpoStoreUnavailable", {
  cause: Schema.Defect()
}) {}

export class SilpoConnectionStore extends Context.Service<
  SilpoConnectionStore,
  {
    readonly get: (id: SilpoConnectionId) => Effect.Effect<Option.Option<StoredSilpoConnection>, SilpoStoreUnavailable>
    readonly forMember: (
      memberId: MemberId
    ) => Effect.Effect<Option.Option<StoredSilpoConnection>, SilpoStoreUnavailable>
    readonly save: (stored: StoredSilpoConnection) => Effect.Effect<void, SilpoStoreUnavailable>
    readonly remove: (id: SilpoConnectionId) => Effect.Effect<void, SilpoStoreUnavailable>
  }
>()("@refood/domain/SilpoConnectionStore") {}

/** One message in a ChatThread. */
export const ChatMessage = Schema.Struct({
  author: Schema.Literals(["member", "agent"]),
  text: Schema.String.check(Schema.isMaxLength(20_000)),
  at: Schema.DateTimeUtcFromString
})
export type ChatMessage = typeof ChatMessage.Type

export class ChatThreadNotFound extends Schema.TaggedError<ChatThreadNotFound>()("ChatThreadNotFound", {}) {}

export class ChatStoreUnavailable extends Schema.TaggedError<ChatStoreUnavailable>()("ChatStoreUnavailable", {
  cause: Schema.Defect()
}) {}

/**
 * Chat threads for the agent. Every method is scoped to the calling Member by the implementation,
 * so a thread that belongs to someone else, and is not shared with their Household, reads as
 * `ChatThreadNotFound`.
 */
export class ChatThreadStore extends Context.Service<
  ChatThreadStore,
  {
    readonly get: (id: ChatThreadId) => Effect.Effect<ChatThread, ChatThreadNotFound | ChatStoreUnavailable>
    readonly create: (thread: ChatThread) => Effect.Effect<void, ChatStoreUnavailable>
    readonly append: (
      id: ChatThreadId,
      message: ChatMessage
    ) => Effect.Effect<void, ChatThreadNotFound | ChatStoreUnavailable>
    readonly recent: (
      id: ChatThreadId,
      limit: number
    ) => Effect.Effect<readonly ChatMessage[], ChatThreadNotFound | ChatStoreUnavailable>
  }
>()("@refood/domain/ChatThreadStore") {}

export class TranslationUnavailable extends Schema.TaggedError<TranslationUnavailable>()("TranslationUnavailable", {
  cause: Schema.Defect()
}) {}

/**
 * Translates a RecipeRevision's text into the other language. The implementation is a model call
 * without tools, treats the source as quoted data, parses its output with `RecipeContent`, and
 * keeps amounts, units and ids as they are. Callers cache by revision, locale and translator version.
 */
export class RecipeTranslator extends Context.Service<
  RecipeTranslator,
  {
    readonly version: string
    readonly translate: (
      revisionId: RecipeRevisionId,
      content: RecipeContent,
      to: Locale
    ) => Effect.Effect<RecipeContent, TranslationUnavailable>
  }
>()("@refood/domain/RecipeTranslator") {}
