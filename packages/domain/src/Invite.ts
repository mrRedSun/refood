import { DateTime, Duration, Option, Result, Schema } from "effect"
import { HouseholdId, InviteId, MemberId } from "./Ids.ts"
import { Household } from "./Household.ts"

/**
 * How long a Household invite stays open unless the app's configuration says otherwise. Telegram
 * link tokens follow the same rules with a much shorter lifetime.
 */
export const defaultInviteLifetime = Duration.hours(72)

/** What a single-use token has been through: everything the rules below need, and nothing else. */
export interface OneTimeTokenState {
  readonly expiresAt: DateTime.Utc
  readonly usedAt: Option.Option<DateTime.Utc>
  readonly revokedAt: Option.Option<DateTime.Utc>
}

/** Why a single-use token can no longer be used. */
export const TokenRefusal = Schema.Literals(["Used", "Revoked", "Expired"])
export type TokenRefusal = typeof TokenRefusal.Type

/**
 * The rule for Household invites and, later, Telegram link tokens: a token is used at most once,
 * not after it was revoked, and not at or after its expiry. Revocation and use are reported before
 * expiry, because they say more to the person holding the link.
 */
export const checkOneTimeToken = (state: OneTimeTokenState, now: DateTime.Utc): Result.Result<void, TokenRefusal> => {
  if (Option.isSome(state.revokedAt)) {
    return Result.fail("Revoked")
  }
  if (Option.isSome(state.usedAt)) {
    return Result.fail("Used")
  }
  if (!DateTime.isLessThan(now, state.expiresAt)) {
    return Result.fail("Expired")
  }
  return Result.succeed(undefined)
}

/** Where an invite stands, as a Member of its Household sees it in the list. */
export const InviteStatus = Schema.Literals(["Open", "Used", "Revoked", "Expired"])
export type InviteStatus = typeof InviteStatus.Type

export const inviteStatus = (state: OneTimeTokenState, now: DateTime.Utc): InviteStatus =>
  Result.match(checkOneTimeToken(state, now), { onSuccess: () => "Open", onFailure: (refusal) => refusal })

/** An invite as the Members of its Household see it. The token itself is shown only once, when it is made. */
export const HouseholdInvite = Schema.Struct({
  id: InviteId,
  householdId: HouseholdId,
  invitedBy: MemberId,
  createdAt: Schema.DateTimeUtcFromString,
  expiresAt: Schema.DateTimeUtcFromString,
  status: InviteStatus
})
export type HouseholdInvite = typeof HouseholdInvite.Type

/** A new invite with the link to send. The link holds the token and is never shown again. */
export const CreatedInvite = Schema.Struct({
  invite: HouseholdInvite,
  url: Schema.NonEmptyString
})
export type CreatedInvite = typeof CreatedInvite.Type

/** What the confirm page shows before the invitee joins: the Household and who invited them. */
export interface InvitePreview {
  readonly household: Household
  readonly inviterName: string
  readonly state: OneTimeTokenState
}
