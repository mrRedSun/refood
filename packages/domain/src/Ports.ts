import { Context, Data, Effect, type Option, Schema } from "effect"
import { ChatCard, type ProposedAction } from "./AgentEvent.ts"
import type { ChefModelChoice } from "./ChefModel.ts"
import type { HouseholdTarget, KitchenNote, MemberPrivateData, MemberProfile } from "./Household.ts"
import {
  AgentCheckpointId,
  ChatCardId,
  ChatMessageId,
  ChatPhotoId,
  type ChatThreadId,
  type HouseholdId,
  type MemberId,
  type RecipeRevisionId,
  type SilpoConnectionId
} from "./Ids.ts"
import type { Dish } from "./DishSearch.ts"
import type { FoodQuestion, RawEstimate } from "./FoodEstimates.ts"
import type { FoodLookup, NamedLine } from "./Foods.ts"
import type { Locale } from "./Locale.ts"
import type { PantryItem } from "./Pantry.ts"
import type { RecipeImage } from "./Photo.ts"
import type { PhotoTarget } from "./PhotoRetry.ts"
import { type ChatThread, SilpoConnection } from "./Records.ts"
import type { Amount } from "./Quantity.ts"
import type { Hold } from "./Reservations.ts"
import type { RecipeText } from "./Translation.ts"

// Ports: services that a package uses without importing the package that owns the I/O. Each is
// implemented elsewhere and joined at an app's entry point (docs/ARCHITECTURE.md, "Import matrix").

/** The page a catalogue recipe came from, cited where grounding contributes to a Recipe: an `http(s)` URL. */
export const CatalogueSourceUrl = Schema.String.check(
  Schema.isMaxLength(2048),
  Schema.isPattern(/^https?:\/\/[^\s/?#]+\S*$/)
)
export type CatalogueSourceUrl = typeof CatalogueSourceUrl.Type

/**
 * A recipe from the read-only Food.com catalogue. It has ingredient names and a method, never
 * amounts. `url` is its source page, absent when the catalogue has none that is a web address.
 */
export const CatalogueRecipe = Schema.Struct({
  id: Schema.Int,
  title: Schema.NonEmptyString,
  ingredients: Schema.Array(Schema.NonEmptyString),
  steps: Schema.Array(Schema.String),
  url: Schema.optionalKey(CatalogueSourceUrl)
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
 * Another Member of the Household already shares their cart with it; a Household has at most one
 * shared cart at a time, so that one has to stop sharing first.
 */
export class SilpoCartAlreadyShared extends Data.TaggedError("SilpoCartAlreadyShared") {}

/**
 * SilpoConnections and their tokens. Tokens and settings are written by separate methods, so a
 * Member changing a setting at the moment a refresh stores rotated tokens cannot write the old
 * ciphertext back.
 *
 * The store takes Member and Household ids as arguments, so a caller passes only the acting
 * Member's own ids from `HouseholdScope`, never ids that came with a request.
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
    readonly create: (
      stored: StoredSilpoConnection
    ) => Effect.Effect<void, SilpoCartAlreadyShared | SilpoStoreUnavailable>
    readonly saveTokens: (
      id: SilpoConnectionId,
      tokens: EncryptedSilpoTokens
    ) => Effect.Effect<void, SilpoStoreUnavailable>
    readonly setShared: (
      id: SilpoConnectionId,
      shared: boolean
    ) => Effect.Effect<void, SilpoCartAlreadyShared | SilpoStoreUnavailable>
    readonly setStatus: (
      id: SilpoConnectionId,
      status: SilpoConnection["status"]
    ) => Effect.Effect<void, SilpoStoreUnavailable>
    readonly remove: (id: SilpoConnectionId) => Effect.Effect<void, SilpoStoreUnavailable>
  }
>()("@refood/domain/SilpoConnectionStore") {}

/** Another process held a connection's refresh lock for longer than the wait allows. Try again later. */
export class SilpoRefreshBusy extends Schema.TaggedError<SilpoRefreshBusy>()("SilpoRefreshBusy", {}) {}

/**
 * An earlier refresh started and never finished, so Silpo may have rotated the refresh token and
 * the new one was never stored. `packages/silpo` reports this as `SilpoReauthorizationRequired`.
 */
export class SilpoRefreshInterrupted extends Schema.TaggedError<SilpoRefreshInterrupted>()(
  "SilpoRefreshInterrupted",
  {}
) {}

/** The connection was removed while a refresh waited for its lock; there is nothing to refresh. */
export class SilpoConnectionGone extends Schema.TaggedError<SilpoConnectionGone>()("SilpoConnectionGone", {}) {}

/**
 * Single-flight Silpo token refresh across processes, since Silpo may accept a refresh token only
 * once (docs/ARCHITECTURE.md, `packages/silpo`).
 *
 * `run` takes a session advisory lock for the connection on a dedicated database connection,
 * outside any transaction, with a short wait. It then marks the refresh as started, runs `refresh`
 * (the call to Silpo, which returns the new ciphertext), stores the result and clears the mark in
 * one write, and only then releases the lock. A typed failure of `refresh` clears the mark, since
 * no new token was issued; a defect or an interruption leaves it. A mark found when the lock is
 * taken is reported as `SilpoRefreshInterrupted`, and a connection removed meanwhile as
 * `SilpoConnectionGone`. `packages/db` provides it as `SilpoRefreshLockLive`.
 */
export class SilpoRefreshLock extends Context.Service<
  SilpoRefreshLock,
  {
    readonly run: <E, R>(
      id: SilpoConnectionId,
      refresh: Effect.Effect<EncryptedSilpoTokens, E, R>
    ) => Effect.Effect<
      void,
      E | SilpoRefreshBusy | SilpoRefreshInterrupted | SilpoConnectionGone | SilpoStoreUnavailable,
      R
    >
  }
>()("@refood/domain/SilpoRefreshLock") {}

/**
 * refood's one OAuth client at a Silpo authorization server, keyed by that server's issuer. A
 * public client: it authenticates with PKCE, and holds no secret.
 */
export const SilpoClientRegistration = Schema.Struct({
  issuer: Schema.NonEmptyString,
  clientId: Schema.NonEmptyString
})
export type SilpoClientRegistration = typeof SilpoClientRegistration.Type

/** The app-wide Silpo client registrations made with Dynamic Client Registration. */
export class SilpoClientStore extends Context.Service<
  SilpoClientStore,
  {
    readonly get: (issuer: string) => Effect.Effect<Option.Option<SilpoClientRegistration>, SilpoStoreUnavailable>
    /**
     * Stores a registration unless one exists for its issuer, and returns the one stored, so two
     * processes that registered at once agree on one client.
     */
    readonly saveIfAbsent: (
      registration: SilpoClientRegistration
    ) => Effect.Effect<SilpoClientRegistration, SilpoStoreUnavailable>
  }
>()("@refood/domain/SilpoClientStore") {}

/**
 * A change a message holds, which Undo names by its AgentCheckpoint: the reply's own turn, the save
 * of one of its suggestion cards, or one of its proposals the Member tapped.
 */
export const MessageChange = Schema.Struct({
  checkpointId: AgentCheckpointId,
  of: Schema.Union([
    Schema.TaggedStruct("Turn", {}),
    Schema.TaggedStruct("Save", { cardId: ChatCardId }),
    Schema.TaggedStruct("Applied", { cardId: ChatCardId })
  ])
})
export type MessageChange = typeof MessageChange.Type

/** One message in a ChatThread. */
export const ChatMessage = Schema.Struct({
  /** The name its sender gave a Member's message. The chef's replies and older messages have none. */
  id: Schema.optionalKey(ChatMessageId),
  author: Schema.Literals(["member", "agent"]),
  text: Schema.String.check(Schema.isMaxLength(20_000)),
  at: Schema.DateTimeUtcFromString,
  /**
   * Whether the message can carry imported content, as an agent reply from a marked turn does.
   * A later turn that reads it is marked too (docs/ARCHITECTURE.md, "Untrusted content in turns").
   */
  holdsImported: Schema.Boolean,
  /** The photos sent with the message, in order. Only a Member's message has any. */
  photos: Schema.Array(ChatPhotoId).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
    Schema.withConstructorDefault(Effect.succeed([]))
  ),
  /** The cards shown with the message, in order. A Member's message has none. */
  cards: Schema.Array(ChatCard),
  /**
   * What the message changed that can be undone, so Undo survives a reload. A Member's message has
   * none, and a reply kept before checkpoints were stored has none either.
   */
  changes: Schema.Array(MessageChange).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
    Schema.withConstructorDefault(Effect.succeed([]))
  )
})
export type ChatMessage = typeof ChatMessage.Type

export class ChatThreadNotFound extends Schema.TaggedError<ChatThreadNotFound>()(
  "ChatThreadNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** An I/O failure. It stays in memory: its cause is never sent over HTTP or MCP, or logged as is. */
export class ChatStoreUnavailable extends Data.TaggedError("ChatStoreUnavailable")<{ readonly cause: unknown }> {}

/** A message names a photo that is not the Member's own to send: unknown, already sent or gone. */
export class ChatPhotoNotFound extends Schema.TaggedError<ChatPhotoNotFound>()(
  "ChatPhotoNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** The thread has a message of this id already: it was sent before, and is not stored again. */
export class ChatMessageRepeated extends Data.TaggedError("ChatMessageRepeated")<{}> {}

/** Reads the stored image of a chat photo for a viewer. */
export class ChatPhotoFiles extends Context.Service<
  ChatPhotoFiles,
  {
    /** The stored WebP, or none when the photo was deleted or the viewer may not see it. */
    readonly read: (viewer: ChatViewer, id: ChatPhotoId) => Effect.Effect<Option.Option<Uint8Array>>
  }
>()("@refood/domain/ChatPhotoFiles") {}

/** Who is reading or writing a chat thread. */
export interface ChatViewer {
  readonly memberId: MemberId
  readonly householdId: HouseholdId
}

/** A proposal taken for applying, and the cards that now say so. */
export interface ClaimedProposal {
  readonly action: ProposedAction
  readonly cardIds: readonly ChatCardId[]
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
    /**
     * Keeps a message, and gives it the photos it names, which only their uploader's message takes.
     * A message whose id the thread has is refused, and changes nothing.
     */
    readonly append: (
      viewer: ChatViewer,
      id: ChatThreadId,
      message: ChatMessage
    ) => Effect.Effect<void, ChatThreadNotFound | ChatPhotoNotFound | ChatMessageRepeated | ChatStoreUnavailable>
    /**
     * Keeps one card of the reply that is still being written, so a suggestion can be saved and the
     * card survives a reload before the reply ends. Called again, it replaces the card. `append`
     * then places the message's cards with it. Only the owner can.
     */
    readonly showCard: (
      viewer: ChatViewer,
      id: ChatThreadId,
      card: ChatCard
    ) => Effect.Effect<void, ChatThreadNotFound | ChatStoreUnavailable>
    /**
     * Takes a waiting proposal of the viewer's own thread for applying, once. With a card id it
     * answers that card's action, or none when it is not waiting any more. Without one, as from a
     * page or a bot that has no id, it takes every waiting card of the same action and answers
     * `action`, whether or not there was one.
     */
    readonly claimProposal: (
      viewer: ChatViewer,
      action: ProposedAction,
      cardId: Option.Option<ChatCardId>
    ) => Effect.Effect<Option.Option<ClaimedProposal>, ChatStoreUnavailable>
    /**
     * Keeps the AgentCheckpoint of the call that claimed proposals ran, so their Undo survives a
     * reload. Only the owner's cards take it.
     */
    readonly recordApplied: (
      viewer: ChatViewer,
      cardIds: readonly ChatCardId[],
      checkpointId: AgentCheckpointId
    ) => Effect.Effect<void, ChatStoreUnavailable>
    /** Puts claimed proposals back to waiting, as when applying one failed. */
    readonly releaseProposals: (
      viewer: ChatViewer,
      cardIds: readonly ChatCardId[]
    ) => Effect.Effect<void, ChatStoreUnavailable>
    /** Shares a thread with the Household, or stops sharing it. Only the owner can. */
    readonly setShared: (
      viewer: ChatViewer,
      id: ChatThreadId,
      shared: boolean
    ) => Effect.Effect<void, ChatThreadNotFound | ChatStoreUnavailable>
    /** The last `limit` messages, oldest first. */
    readonly recent: (
      viewer: ChatViewer,
      id: ChatThreadId,
      limit: number
    ) => Effect.Effect<readonly ChatMessage[], ChatThreadNotFound | ChatStoreUnavailable>
  }
>()("@refood/domain/ChatThreadStore") {}

/**
 * The model could not give a usable translation: the provider failed, timed out or ran out of
 * allowance, or its answer did not parse or did not match the source's shape. It stays in memory:
 * its cause is never sent over HTTP or MCP, or logged as is.
 */
export class TranslationUnavailable extends Data.TaggedError("TranslationUnavailable")<{ readonly cause: unknown }> {}

/** What to translate: the text of some fields of one RecipeRevision, from its canonical language. */
export interface TranslationRequest {
  readonly revisionId: RecipeRevisionId
  readonly from: Locale
  readonly to: Locale
  readonly text: RecipeText
}

/**
 * Translates the text of a RecipeRevision into the other language. It receives text only, never
 * amounts, units or ids, and returns the same fields with the same number of entries. The
 * implementation is a model call without tools, treats the source as quoted data, and parses its
 * output with `RecipeText`. Callers cache the result by revision, locale, field and `version`, so a
 * new prompt or model comes with a new `version`.
 */
export class RecipeTranslator extends Context.Service<
  RecipeTranslator,
  {
    readonly version: string
    readonly translate: (request: TranslationRequest) => Effect.Effect<RecipeText, TranslationUnavailable>
  }
>()("@refood/domain/RecipeTranslator") {}

/**
 * The model could not be asked about shop products: it failed, timed out, ran out of allowance or
 * answered something that does not parse. Its cause is never sent over HTTP or MCP, or logged as is.
 */
export class ProductMatcherUnavailable extends Data.TaggedError("ProductMatcherUnavailable")<{
  readonly cause: unknown
}> {}

/** One ShoppingList line as the matcher reads it. */
export interface ShopLine {
  readonly name: string
  readonly amount: Option.Option<Amount>
}

/** How to look for one line in the shop. */
export interface LineSearch {
  /** Short Ukrainian shop queries for the plain product. None when nothing is bought for the line. */
  readonly queries: readonly string[]
  /** What one of the thing weighs, when the line counts it. */
  readonly gramsPerPiece: Option.Option<number>
}

/** A product the shop offered, as the matcher reads it. Its title is the shop's text, so it is data. */
export interface OfferedProduct {
  readonly title: string
  /** The pack's size as the shop writes it, or that it is sold by weight. */
  readonly size: string
}

export interface OfferedLine {
  readonly line: ShopLine
  readonly products: readonly OfferedProduct[]
}

/**
 * The judgement a shop's search cannot make: what to search for, and which of the answers is the
 * food a line asks for. Both methods answer in the order of the lines given, with none for a line
 * the model left out. The implementation is a model call without tools that treats names and titles
 * as quoted data.
 */
export class ProductMatcher extends Context.Service<
  ProductMatcher,
  {
    readonly searches: (
      lines: readonly ShopLine[]
    ) => Effect.Effect<readonly Option.Option<LineSearch>[], ProductMatcherUnavailable>
    /** For each line, the positions in its `products` of those that are what it asks for, best first. */
    readonly judge: (
      lines: readonly OfferedLine[]
    ) => Effect.Effect<readonly Option.Option<readonly number[]>[], ProductMatcherUnavailable>
  }
>()("@refood/domain/ProductMatcher") {}

/** A photo of a dish for a card, stored for the viewer's Household with its credit. */
export class DishPhotos extends Context.Service<
  DishPhotos,
  {
    /**
     * A fitting photo of `dish` from the openly licensed photo sources, or none. It never fails:
     * a source that does not answer, or nothing that fits, is none. When a source was busy, the
     * lookup is kept and tried again later for `target`, which then gets the photo. A Recipe that
     * gets nothing keeps its lookup for a day, so that opening it again asks nothing.
     */
    readonly find: (viewer: ChatViewer, dish: Dish, target: PhotoTarget) => Effect.Effect<Option.Option<RecipeImage>>
  }
>()("@refood/domain/DishPhotos") {}

/**
 * The photo sources that asked to be left alone, and until when, in epoch milliseconds. Kept where
 * every process sees it and a restart does not lose it. Neither call fails: the process still
 * remembers its own pauses.
 */
export class PhotoSourcePauses extends Context.Service<
  PhotoSourcePauses,
  {
    readonly read: Effect.Effect<ReadonlyMap<string, number>>
    readonly keep: (group: string, until: number) => Effect.Effect<void>
  }
>()("@refood/domain/PhotoSourcePauses") {}

/**
 * What a photo source answered to requests whose answers its terms ask to keep. Kept where every
 * process sees it and a restart does not lose it. `request` is a digest that names no key and no
 * search words. Neither call fails: without the store, the source is asked again. Times are in epoch
 * milliseconds.
 */
export class PhotoSourceAnswers extends Context.Service<
  PhotoSourceAnswers,
  {
    /** The answer kept for `request`, unless it has expired at `now`. */
    readonly read: (request: string, now: number) => Effect.Effect<Option.Option<string>>
    /** Keeps `answer` until `until`, and forgets every answer that has expired at `now`. */
    readonly keep: (request: string, answer: string, until: number, now: number) => Effect.Effect<void>
  }
>()("@refood/domain/PhotoSourceAnswers") {}

/**
 * What shapes a turn: the Household's KitchenNotes, targets and Members, and the viewer's own
 * private data. It never holds another Member's private data.
 */
export interface HouseholdSnapshot {
  readonly notes: readonly KitchenNote[]
  readonly targets: readonly HouseholdTarget[]
  readonly members: readonly MemberProfile[]
  readonly own: Option.Option<MemberPrivateData>
  /** Every PantryItem, by place and then name. */
  readonly pantry: readonly PantryItem[]
  /** What the meals not yet eaten hold of the Pantry, by day. */
  readonly held: readonly Hold[]
}

/** An I/O failure. It stays in memory: its cause is never sent over HTTP or MCP, or logged as is. */
export class HouseholdContextUnavailable extends Data.TaggedError("HouseholdContextUnavailable")<{
  readonly cause: unknown
}> {}

/** The Household data the agent puts into a prompt, read for one viewer. */
export class HouseholdContextSource extends Context.Service<
  HouseholdContextSource,
  {
    readonly load: (viewer: ChatViewer) => Effect.Effect<HouseholdSnapshot, HouseholdContextUnavailable>
  }
>()("@refood/domain/HouseholdContextSource") {}

/** An I/O failure, handled like `HouseholdContextUnavailable`: the turn goes on without the choice. */
export class ChefModelUnavailable extends Data.TaggedError("ChefModelUnavailable")<{
  readonly cause: unknown
}> {}

/** What the app's settings chose for the chef, read anew before each turn. */
export class ChefModelSource extends Context.Service<
  ChefModelSource,
  { readonly chosen: Effect.Effect<Option.Option<ChefModelChoice>, ChefModelUnavailable> }
>()("@refood/domain/ChefModelSource") {}

/** The foods the reference list and the kept estimates know, for the lines someone is about to read. */
export class KnownFoods extends Context.Service<
  KnownFoods,
  {
    /**
     * The foods to count these lines with: the reference list and the estimates, and first the
     * corrections of `household` when one is given.
     */
    readonly forLines: (lines: readonly NamedLine[], household: Option.Option<HouseholdId>) => Effect.Effect<FoodLookup>
  }
>()("@refood/domain/KnownFoods") {}

/**
 * The model gave no usable answer. `unreachable`: it was not heard from, so the same foods can be
 * asked again. `unreadable`: it answered with something else, which the foods themselves may cause.
 */
export class FoodEstimatorUnavailable extends Data.TaggedError("FoodEstimatorUnavailable")<{
  readonly reason: "unreachable" | "unreadable"
  readonly cause: unknown
}> {}

/** The model's figures for several foods at once, one answer or none per question, in their order. */
export class FoodEstimator extends Context.Service<
  FoodEstimator,
  {
    readonly estimate: (
      questions: readonly FoodQuestion[]
    ) => Effect.Effect<readonly Option.Option<RawEstimate>[], FoodEstimatorUnavailable>
  }
>()("@refood/domain/FoodEstimator") {}
