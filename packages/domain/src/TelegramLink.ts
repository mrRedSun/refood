import { Duration, Schema } from "effect"
import { TokenRefusal } from "./Invite.ts"

/** How long a Telegram link token stays usable (docs/ARCHITECTURE.md, "apps/bot"). */
export const telegramLinkLifetime = Duration.minutes(10)

/** Telegram's numeric id of a user. It never changes, unlike the username. */
export const TelegramUserId = Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand("TelegramUserId"))
export type TelegramUserId = typeof TelegramUserId.Type

/** A Telegram account as the confirm page and Profile name it. */
export const TelegramAccount = Schema.Struct({
  userId: TelegramUserId,
  username: Schema.OptionFromNullOr(Schema.NonEmptyString),
  displayName: Schema.NonEmptyString
})
export type TelegramAccount = typeof TelegramAccount.Type

/** No link token or linked account matches. */
export class TelegramLinkNotFound extends Schema.TaggedError<TelegramLinkNotFound>()(
  "TelegramLinkNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** A link token that was used or has expired. */
export class TelegramLinkUnusable extends Schema.TaggedError<TelegramLinkUnusable>()(
  "TelegramLinkUnusable",
  { reason: TokenRefusal },
  { httpApiStatus: 410 }
) {}

/** The Telegram account already belongs to a Member. It has to be unlinked first. */
export class TelegramAlreadyLinked extends Schema.TaggedError<TelegramAlreadyLinked>()(
  "TelegramAlreadyLinked",
  {},
  { httpApiStatus: 409 }
) {}
