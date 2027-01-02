import { Context, Schema, SchemaTransformation } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSchema, HttpApiSecurity } from "effect/http-api"
import { ServiceCause } from "./Outage.ts"
import { RevisionConflict } from "./Errors.ts"
import { Household, MemberProfile } from "./Household.ts"
import {
  AvatarId,
  ChatPhotoId,
  HouseholdId,
  InviteId,
  McpGrantId,
  MediaId,
  MemberId,
  PersonalTokenId,
  RecipeId,
  RecipeRevisionId
} from "./Ids.ts"
import { CreatedInvite, HouseholdInvite, TokenRefusal } from "./Invite.ts"
import { Locale } from "./Locale.ts"
import { ConnectedClient, CreatedPersonalToken, McpAccessNotFound, NewPersonalToken, PersonalToken } from "./Mcp.ts"
import { PhotoRef, PhotoSearchResult, RecipeImage } from "./Photo.ts"
import { TelegramAccount, TelegramLinkNotFound, TelegramUserId } from "./TelegramLink.ts"
import { Ingredient, RecipeContent, RecipeStep } from "./Recipe.ts"
import { recipeDetails } from "./RevisionDiff.ts"
import { TextOrigin, TranslatableField } from "./Translation.ts"
import { AggregateVersion } from "./Version.ts"

/** The answer to a health check. */
export const Health = Schema.Struct({
  status: Schema.Literal("ok"),
  /** Chat turns and tapped changes running now. A release waits for none before it stops the api. */
  runningTurns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
})
export type Health = typeof Health.Type

/** Endpoints that need no Member: health only, for now. */
export class SystemGroup extends HttpApiGroup.make("system", { topLevel: true }).add(
  HttpApiEndpoint.get("health", "/health", { success: Health })
) {}

/**
 * The signed-in Member, as the session names them. A Member exists from their first sign-in, and
 * belongs to a Household once they create one or accept an invite.
 */
export const SignedInMember = Schema.Struct({
  id: MemberId,
  displayName: Schema.NonEmptyString,
  locale: Locale,
  householdId: Schema.OptionFromNullOr(HouseholdId)
})
export type SignedInMember = typeof SignedInMember.Type

/** The Member a request's session belongs to, provided by `SessionAuth`. */
export class CurrentMember extends Context.Service<CurrentMember, SignedInMember>()("@refood/domain/CurrentMember") {}

/** The request has no valid session. The web app sends the Member to `/auth/sign-in`. */
export class SignInRequired extends Schema.TaggedError<SignInRequired>()(
  "SignInRequired",
  {},
  { httpApiStatus: 401 }
) {}

/** The endpoint acts on the Member's Household, and they have none yet. */
export class HouseholdRequired extends Schema.TaggedError<HouseholdRequired>()(
  "HouseholdRequired",
  {},
  { httpApiStatus: 409 }
) {}

/** A Member belongs to one Household at a time, so they cannot create or join another. */
export class AlreadyInHousehold extends Schema.TaggedError<AlreadyInHousehold>()(
  "AlreadyInHousehold",
  {},
  { httpApiStatus: 409 }
) {}

/** No invite of the caller's Household has this id. */
/** No Member of the caller's Household has this id: unknown, gone already, or in another Household. */
export class MemberNotFound extends Schema.TaggedError<MemberNotFound>()(
  "MemberNotFound",
  {},
  { httpApiStatus: 404 }
) {}

export class InviteNotFound extends Schema.TaggedError<InviteNotFound>()(
  "InviteNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** An invite that was used, revoked or has expired. */
export class InviteUnusable extends Schema.TaggedError<InviteUnusable>()(
  "InviteUnusable",
  { reason: TokenRefusal },
  { httpApiStatus: 410 }
) {}

/** The session cookie. `__Host-` keeps it to this exact origin, over HTTPS, for every path. */
export const sessionCookie = HttpApiSecurity.apiKey({ in: "cookie", key: "__Host-refood_session" })

/** Resolves the session cookie to the `CurrentMember`, or refuses the request with `SignInRequired`. */
export class SessionAuth extends HttpApiMiddleware.Service<SessionAuth, { provides: CurrentMember }>()(
  "@refood/domain/SessionAuth",
  { security: { session: sessionCookie }, error: SignInRequired }
) {}

/** Sign-out and the signed-in Member. Signing in itself is a browser redirect, outside this contract. */
export class AuthGroup extends HttpApiGroup.make("auth")
  .add(
    HttpApiEndpoint.get("me", "/me", { success: SignedInMember }).middleware(SessionAuth),
    HttpApiEndpoint.post("signOut", "/sign-out", { success: HttpApiSchema.NoContent })
  )
  .prefix("/api/auth") {}

/** The Member's Household and the Members in it. Nobody's body data is part of this. */
export const HouseholdView = Schema.Struct({
  household: Household,
  members: Schema.Array(MemberProfile)
})
export type HouseholdView = typeof HouseholdView.Type

/** A Household name as a Member types it: surrounding spaces are dropped. */
export const HouseholdName = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(80))

export class HouseholdsGroup extends HttpApiGroup.make("households")
  .add(
    HttpApiEndpoint.post("create", "/", {
      payload: Schema.Struct({ name: HouseholdName }),
      success: HouseholdView.pipe(HttpApiSchema.status(201)),
      error: AlreadyInHousehold
    }),
    HttpApiEndpoint.get("current", "/current", { success: HouseholdView, error: HouseholdRequired }),
    HttpApiEndpoint.post("createInvite", "/current/invites", {
      success: CreatedInvite.pipe(HttpApiSchema.status(201)),
      error: HouseholdRequired
    }),
    HttpApiEndpoint.get("listInvites", "/current/invites", {
      success: Schema.Array(HouseholdInvite),
      error: HouseholdRequired
    }),
    HttpApiEndpoint.delete("revokeInvite", "/current/invites/:id", {
      params: { id: InviteId },
      success: HttpApiSchema.NoContent,
      error: [HouseholdRequired, InviteNotFound]
    }),
    /**
     * The caller leaves their Household, or removes another Member of it; any Member may do either.
     * Every way in of that Member ends at once: sessions, tokens, MCP clients, Telegram links and
     * their Silpo connection. What they wrote for the Household stays.
     */
    HttpApiEndpoint.delete("removeMember", "/current/members/:memberId", {
      params: { memberId: MemberId },
      success: HttpApiSchema.NoContent,
      error: [HouseholdRequired, MemberNotFound]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/households") {}

/** The Member's MCP access, for Profile: connected clients and personal tokens. */
export class McpAccessGroup extends HttpApiGroup.make("mcpAccess")
  .add(
    HttpApiEndpoint.get("listClients", "/clients", { success: Schema.Array(ConnectedClient) }),
    HttpApiEndpoint.delete("revokeClient", "/clients/:id", {
      params: { id: McpGrantId },
      success: HttpApiSchema.NoContent,
      error: McpAccessNotFound
    }),
    HttpApiEndpoint.get("listTokens", "/tokens", { success: Schema.Array(PersonalToken) }),
    HttpApiEndpoint.post("createToken", "/tokens", {
      payload: NewPersonalToken,
      success: CreatedPersonalToken.pipe(HttpApiSchema.status(201))
    }),
    HttpApiEndpoint.delete("revokeToken", "/tokens/:id", {
      params: { id: PersonalTokenId },
      success: HttpApiSchema.NoContent,
      error: McpAccessNotFound
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/mcp-access") {}

/** A Recipe as the api returns it: the aggregate with the content of its current revision. */
export const RecipeView = Schema.Struct({
  id: RecipeId,
  revisionId: RecipeRevisionId,
  revisionNumber: Schema.Int,
  version: AggregateVersion,
  content: RecipeContent,
  image: Schema.OptionFromNullOr(RecipeImage),
  authorId: MemberId,
  revisedAt: Schema.DateTimeUtcFromString
})
export type RecipeView = typeof RecipeView.Type

/** One entry of a Recipe's history. A purged revision keeps its place but no content. */
export const RevisionEntry = Schema.Struct({
  id: RecipeRevisionId,
  number: Schema.Int,
  content: Schema.OptionFromNullOr(RecipeContent),
  image: Schema.OptionFromNullOr(RecipeImage),
  createdAt: Schema.DateTimeUtcFromString
})
export type RevisionEntry = typeof RevisionEntry.Type

/** One difference between two RecipeRevisions, as `diffRecipe` reports it. */
export const RecipeChangeView = Schema.TaggedUnion({
  TitleChanged: { before: Schema.String, after: Schema.String },
  ServingsChanged: { before: Schema.Int, after: Schema.Int },
  IngredientAdded: { ingredient: Ingredient },
  IngredientRemoved: { ingredient: Ingredient },
  IngredientChanged: { before: Ingredient, after: Ingredient },
  StepsChanged: { before: Schema.Array(RecipeStep), after: Schema.Array(RecipeStep) },
  DetailChanged: {
    detail: Schema.Literals(recipeDetails),
    before: Schema.OptionFromNullOr(Schema.String),
    after: Schema.OptionFromNullOr(Schema.String)
  },
  ImageChanged: { before: Schema.OptionFromNullOr(RecipeImage), after: Schema.OptionFromNullOr(RecipeImage) }
})

/** No live Recipe of the caller's Household has this id. Another Household's reads the same. */
export class RecipeNotFound extends Schema.TaggedError<RecipeNotFound>()(
  "RecipeNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** The Recipe has no revision with this id. */
export class RevisionNotFound extends Schema.TaggedError<RevisionNotFound>()(
  "RevisionNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** The revision's content was purged after the undo window, so it cannot be shown or restored. */
export class RevisionPurged extends Schema.TaggedError<RevisionPurged>()(
  "RevisionPurged",
  {},
  { httpApiStatus: 410 }
) {}

/** A translation was asked for more often than the Member's or the client's limit allows. */
export class TranslationRateLimited extends Schema.TaggedError<TranslationRateLimited>()(
  "TranslationRateLimited",
  { retryAfterSeconds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) },
  { httpApiStatus: 429 }
) {}

/** The model could not translate the Recipe just now. The canonical text can still be read. */
export class TranslationFailed extends Schema.TaggedError<TranslationFailed>()(
  "TranslationFailed",
  {},
  { httpApiStatus: 503 }
) {}

/**
 * The fields of a Recipe to read in another language, comma-separated in a query string, such as
 * `title` for a list or `title,details,ingredients,steps` for the whole Recipe.
 */
export const TranslatableFields = Schema.String.pipe(
  Schema.decodeTo(
    Schema.Array(Schema.String),
    SchemaTransformation.transform<readonly string[], string>({
      decode: (text: string) => text.split(","),
      encode: (fields: readonly string[]) => fields.join(",")
    })
  ),
  Schema.decodeTo(Schema.Array(TranslatableField).check(Schema.isMinLength(1), Schema.isMaxLength(4)))
)

/**
 * A RecipeRevision as read in `locale`. `content.locale` stays the canonical language, the one it
 * was written in, and `fields` says which parts are that canonical text and which are translated.
 * Amounts, units, timers and ids are always the canonical values. `translatorVersion` names the
 * translator of the translated fields, and is none when nothing is translated.
 */
export const TranslatedRecipeView = Schema.Struct({
  recipeId: RecipeId,
  revisionId: RecipeRevisionId,
  locale: Locale,
  translatorVersion: Schema.OptionFromNullOr(Schema.String),
  fields: Schema.Struct({ title: TextOrigin, details: TextOrigin, ingredients: TextOrigin, steps: TextOrigin }),
  content: RecipeContent
})
export type TranslatedRecipeView = typeof TranslatedRecipeView.Type

/** The file is not a JPEG, PNG or WebP image that can be decoded. */
export class ImageUnsupported extends Schema.TaggedError<ImageUnsupported>()(
  "ImageUnsupported",
  {},
  { httpApiStatus: 415 }
) {}

/** The image has more bytes or more pixels than the limit. */
export class ImageTooLarge extends Schema.TaggedError<ImageTooLarge>()("ImageTooLarge", {}, { httpApiStatus: 413 }) {}

/** The image could not be downloaded from the link or the photo source. */
export class ImageUnavailable extends Schema.TaggedError<ImageUnavailable>()(
  "ImageUnavailable",
  { reason: Schema.Literals(["refused", "blocked", "timedOut", "unreachable"]) },
  { httpApiStatus: 422 }
) {}

/** The source no longer has this photo, or its license is not one refood accepts. */
export class PhotoNotFound extends Schema.TaggedError<PhotoNotFound>()("PhotoNotFound", {}, { httpApiStatus: 404 }) {}

/** The photo source did not answer. */
export class PhotoSourceUnavailable extends Schema.TaggedError<PhotoSourceUnavailable>()(
  "PhotoSourceUnavailable",
  { outage: ServiceCause },
  { httpApiStatus: 502 }
) {}

/** No image of the caller's Household has this id. Another Household's reads the same. */
export class MediaNotFound extends Schema.TaggedError<MediaNotFound>()("MediaNotFound", {}, { httpApiStatus: 404 }) {}

/** The photo a Member chose for a Recipe: one the finder offered, or a link to an image. */
export const PhotoChoice = Schema.TaggedUnion({
  Found: { ref: PhotoRef },
  Link: { url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)) }
})
export type PhotoChoice = typeof PhotoChoice.Type

/** What a Member types to search for other photos than the Recipe's title finds. */
const PhotoSearchTerm = Schema.String.check(Schema.isMaxLength(200), Schema.isPattern(/\S/u))

export const WebpBytes = Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array({ contentType: "image/webp" }))

const recipeParams = { id: RecipeId }
const recipeErrors = [HouseholdRequired, RecipeNotFound] as const

/** What looking for an opened Recipe's photo came to: the Recipe, once it has taken the photo. */
export const PhotoLookedFor = Schema.Struct({ recipe: Schema.OptionFromNullOr(RecipeView) })
export type PhotoLookedFor = typeof PhotoLookedFor.Type

/**
 * The Household's Recipes. Every change appends a RecipeRevision, a write names the revision or
 * version it was based on, and a stale one is `RevisionConflict`. A revision can be read in the
 * other language, translated field by field and cached; evicting a cached translation makes the
 * next read translate it again.
 */
export class RecipesGroup extends HttpApiGroup.make("recipes")
  .add(
    HttpApiEndpoint.get("list", "/", {
      query: {
        q: Schema.optional(Schema.Trim.check(Schema.isMaxLength(200))),
        limit: Schema.optional(
          Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 100 }))
        )
      },
      success: Schema.Array(RecipeView),
      error: HouseholdRequired
    }),
    HttpApiEndpoint.get("listDeleted", "/deleted", {
      query: {
        limit: Schema.optional(
          Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 100 }))
        )
      },
      success: Schema.Array(RecipeView),
      error: HouseholdRequired
    }),
    HttpApiEndpoint.post("create", "/", {
      payload: RecipeContent,
      success: RecipeView.pipe(HttpApiSchema.status(201)),
      error: HouseholdRequired
    }),
    HttpApiEndpoint.get("get", "/:id", { params: recipeParams, success: RecipeView, error: recipeErrors }),
    HttpApiEndpoint.put("revise", "/:id", {
      params: recipeParams,
      payload: Schema.Struct({ basedOn: RecipeRevisionId, content: RecipeContent }),
      success: RecipeView,
      error: [...recipeErrors, RevisionConflict]
    }),
    HttpApiEndpoint.delete("remove", "/:id", {
      params: recipeParams,
      query: { version: Schema.NumberFromString.pipe(Schema.decodeTo(AggregateVersion)) },
      success: HttpApiSchema.NoContent,
      error: [...recipeErrors, RevisionConflict]
    }),
    HttpApiEndpoint.post("undelete", "/:id/undelete", {
      params: recipeParams,
      payload: Schema.Struct({ version: AggregateVersion }),
      success: RecipeView,
      error: [...recipeErrors, RevisionConflict, RevisionPurged]
    }),
    HttpApiEndpoint.get("history", "/:id/revisions", {
      params: recipeParams,
      success: Schema.Array(RevisionEntry),
      error: recipeErrors
    }),
    HttpApiEndpoint.get("diff", "/:id/diff", {
      params: recipeParams,
      query: { from: RecipeRevisionId, to: RecipeRevisionId },
      success: Schema.Array(RecipeChangeView),
      error: [...recipeErrors, RevisionNotFound, RevisionPurged]
    }),
    HttpApiEndpoint.get("translation", "/:id/revisions/:revisionId/translations/:locale", {
      params: { ...recipeParams, revisionId: RecipeRevisionId, locale: Locale },
      query: { fields: Schema.optional(TranslatableFields) },
      success: TranslatedRecipeView,
      error: [...recipeErrors, RevisionNotFound, RevisionPurged, TranslationRateLimited, TranslationFailed]
    }),
    HttpApiEndpoint.delete("evictTranslation", "/:id/revisions/:revisionId/translations/:locale", {
      params: { ...recipeParams, revisionId: RecipeRevisionId, locale: Locale },
      success: HttpApiSchema.NoContent,
      error: [...recipeErrors, RevisionNotFound]
    }),
    HttpApiEndpoint.post("restore", "/:id/restore", {
      params: recipeParams,
      payload: Schema.Struct({ revisionId: RecipeRevisionId, basedOn: RecipeRevisionId }),
      success: RecipeView,
      error: [...recipeErrors, RevisionNotFound, RevisionPurged, RevisionConflict]
    }),
    // Each `thumbnailUrl` of the answer is a `previewPhoto` path: the web app's CSP allows no other host.
    HttpApiEndpoint.get("findPhotos", "/:id/photos", {
      params: recipeParams,
      query: { q: Schema.optional(PhotoSearchTerm) },
      success: PhotoSearchResult,
      error: recipeErrors
    }),
    // Opening a Recipe without a photo looks for one, at most once a day, never for a photo removed on
    // purpose. It answers within a short wait; a lookup still running goes on, and a busy source is
    // tried again later.
    HttpApiEndpoint.post("lookForPhoto", "/:id/photo/look", {
      params: recipeParams,
      success: PhotoLookedFor,
      error: recipeErrors
    }),
    HttpApiEndpoint.get("previewPhoto", "/photos/preview", {
      query: { ref: Schema.fromJsonString(PhotoRef) },
      success: WebpBytes,
      error: [
        HouseholdRequired,
        PhotoNotFound,
        PhotoSourceUnavailable,
        ImageUnavailable,
        ImageTooLarge,
        ImageUnsupported
      ]
    }),
    HttpApiEndpoint.put("choosePhoto", "/:id/photo", {
      params: recipeParams,
      payload: Schema.Struct({ basedOn: RecipeRevisionId, photo: PhotoChoice }),
      success: RecipeView,
      error: [
        ...recipeErrors,
        RevisionConflict,
        PhotoNotFound,
        PhotoSourceUnavailable,
        ImageUnavailable,
        ImageTooLarge,
        ImageUnsupported
      ]
    }),
    HttpApiEndpoint.put("uploadPhoto", "/:id/photo/file", {
      params: recipeParams,
      query: { basedOn: RecipeRevisionId },
      payload: HttpApiSchema.StreamUint8Array({ contentType: "application/octet-stream" }),
      success: RecipeView,
      error: [...recipeErrors, RevisionConflict, ImageTooLarge, ImageUnsupported]
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/recipes") {}

const mediaEndpoint = {
  params: { id: MediaId },
  success: WebpBytes,
  error: [HouseholdRequired, MediaNotFound]
}

const chatPhotoEndpoint = {
  params: { id: ChatPhotoId },
  success: WebpBytes,
  error: [HouseholdRequired, MediaNotFound]
}

/** The Household's stored images, as WebP without metadata. */
export class MediaGroup extends HttpApiGroup.make("media")
  .add(
    HttpApiEndpoint.get("image", "/:id", mediaEndpoint),
    HttpApiEndpoint.get("thumbnail", "/:id/thumbnail", mediaEndpoint),
    // A photo of a chat message, for whoever can read its chat.
    HttpApiEndpoint.get("chatPhoto", "/chat/:id", chatPhotoEndpoint),
    HttpApiEndpoint.get("chatPhotoThumbnail", "/chat/:id/thumbnail", chatPhotoEndpoint),
    // A profile picture: the Member's own, or one of their Household's. Needs no Household.
    HttpApiEndpoint.get("avatar", "/avatars/:id", {
      params: { id: AvatarId },
      success: WebpBytes,
      error: MediaNotFound
    })
  )
  .middleware(SessionAuth)
  .prefix("/media") {}

/**
 * The Telegram accounts linked to the signed-in Member, for Profile. Linking itself starts in the
 * bot and ends on a confirm page, outside this contract.
 */
export class TelegramGroup extends HttpApiGroup.make("telegram")
  .add(
    HttpApiEndpoint.get("list", "/links", { success: Schema.Array(TelegramAccount) }),
    HttpApiEndpoint.delete("unlink", "/links/:userId", {
      params: { userId: Schema.NumberFromString.pipe(Schema.decodeTo(TelegramUserId)) },
      success: HttpApiSchema.NoContent,
      error: TelegramLinkNotFound
    })
  )
  .middleware(SessionAuth)
  .prefix("/api/telegram") {}
