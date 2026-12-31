import { HouseholdRequired, type SignedInMember } from "@refood/domain"
import { Effect, Option } from "effect"

/** The Household scope of a signed-in Member, or `HouseholdRequired` when they have none yet. */
export const householdScope = (member: SignedInMember) =>
  Option.match(member.householdId, {
    onNone: () => Effect.fail(new HouseholdRequired()),
    onSome: (householdId) => Effect.succeed({ memberId: member.id, householdId })
  })
