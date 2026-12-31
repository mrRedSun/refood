import { Context, Data, type Effect, type Option, Schema } from "effect"
import type { ChatThreadId, HouseholdId, MemberId, RecipeRevisionId, SilpoConnectionId } from "./Ids.ts"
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

/** An I/O failure. It stays in memory: its cause is never sent over HTTP or MCP, or logged as is. */
export class CatalogueUnavailable extends Data.TaggedError("CatalogueUnavailable")<{ readonly cause: unknown }> {}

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

/** An I/O failure. It stays in memory: its cause is never sent over HTTP or MCP, or logged as is. */
export class SilpoStoreUnavailable extends Data.TaggedError("SilpoStoreUnavailable")<{ readonly cause: unknown }> {}

/**
 * SilpoConnections and their tokens. Tokens and settings are written by separate methods, so a
 * Member changing a setting at the moment a refresh stores rotated tokens cannot write the old
 * ciphertext back.
 */
export class SilpoConnectionStore extends Context.Service<
  SilpoConnectionStore,
  {
    readonly get: (id: SilpoConnectionId) => Effect.Effect<Option.Option<StoredSilpoConnection>, SilpoStoreUnavailable>
    readonly forMember: (
      memberId: MemberId
    ) => Effect.Effect<Option.Option<StoredSilpoConnection>, SilpoStoreUnavailable>
    /** The connection a Member of this Household shared with it, if any. */
    readonly sharedFor: (
      householdId: HouseholdId
    ) => Effect.Effect<Option.Option<StoredSilpoConnection>, SilpoStoreUnavailable>
    /** Stores a new connection for its Member, replacing any earlier one. */
    readonly create: (stored: StoredSilpoConnection) => Effect.Effect<void, SilpoStoreUnavailable>
    readonly saveTokens: (
      id: SilpoConnectionId,
      tokens: EncryptedSilpoTokens
    ) => Effect.Effect<void, SilpoStoreUnavailable>
    readonly setShared: (id: SilpoConnectionId, shared: boolean) => Effect.Effect<void, SilpoStoreUnavailable>
    readonly setStatus: (
      id: SilpoConnectionId,
      status: SilpoConnection["status"]
    ) => Effect.Effect<void, SilpoStoreUnavailable>
    readonly remove: (id: SilpoConnectionId) => Effect.Effect<void, SilpoStoreUnavailable>
  }
>()("@refood/domain/SilpoConnectionStore") {}

/** Another process held a connection's refresh lock for longer than the wait allows. Try again later. */
export class SilpoRefreshBusy extends Data.TaggedError("SilpoRefreshBusy") {}

/**
 * An earlier refresh of this connection started and never finished, so Silpo may have rotated the
 * refresh token and the new one was never stored. The Member has to connect again.
 */
export class SilpoRefreshInterrupted extends Data.TaggedError("SilpoRefreshInterrupted") {}

/**
 * Single-flight token refresh across processes (docs/ARCHITECTURE.md, `packages/silpo`). `run`
 * holds the connection's lock while `refresh` calls Silpo, stores what `refresh` returns and only
 * then releases it. A refresh that a dead process left unfinished is `SilpoRefreshInterrupted`.
 * `packages/db` implements it with a session advisory lock.
 */
export class SilpoRefreshLock extends Context.Service<
  SilpoRefreshLock,
  {
    readonly run: <E, R>(
      id: SilpoConnectionId,
      refresh: Effect.Effect<EncryptedSilpoTokens, E, R>
    ) => Effect.Effect<void, E | SilpoRefreshBusy | SilpoRefreshInterrupted | SilpoStoreUnavailable, R>
  }
>()("@refood/domain/SilpoRefreshLock") {}

/** One message in a ChatThread. */
export const ChatMessage = Schema.Struct({
  author: Schema.Literals(["member", "agent"]),
  text: Schema.String.check(Schema.isMaxLength(20_000)),
  at: Schema.DateTimeUtcFromString
})
export type ChatMessage = typeof ChatMessage.Type

export class ChatThreadNotFound extends Schema.TaggedError<ChatThreadNotFound>()("ChatThreadNotFound", {}) {}

/** An I/O failure. It stays in memory: its cause is never sent over HTTP or MCP, or logged as is. */
export class ChatStoreUnavailable extends Data.TaggedError("ChatStoreUnavailable")<{ readonly cause: unknown }> {}

/** Who is reading or writing a chat thread. */
export interface ChatViewer {
  readonly memberId: MemberId
  readonly householdId: HouseholdId
}

/**
 * Chat threads for the agent. Every method takes the viewer. A thread the viewer neither owns nor
 * sees as shared with their Household reads as `ChatThreadNotFound`. Only the owner can append to
 * a thread or create one, so a shared thread is read-only for the rest of the Household.
 */
export class ChatThreadStore extends Context.Service<
  ChatThreadStore,
  {
    readonly get: (
      viewer: ChatViewer,
      id: ChatThreadId
    ) => Effect.Effect<ChatThread, ChatThreadNotFound | ChatStoreUnavailable>
    readonly create: (viewer: ChatViewer, thread: ChatThread) => Effect.Effect<void, ChatStoreUnavailable>
    readonly append: (
      viewer: ChatViewer,
      id: ChatThreadId,
      message: ChatMessage
    ) => Effect.Effect<void, ChatThreadNotFound | ChatStoreUnavailable>
    readonly recent: (
      viewer: ChatViewer,
      id: ChatThreadId,
      limit: number
    ) => Effect.Effect<readonly ChatMessage[], ChatThreadNotFound | ChatStoreUnavailable>
  }
>()("@refood/domain/ChatThreadStore") {}

export class TranslationUnavailable extends Data.TaggedError("TranslationUnavailable")<{ readonly cause: unknown }> {}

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
