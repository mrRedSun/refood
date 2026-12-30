import { Schema } from "effect"
import { BodyProfile } from "./Energy.ts"
import { HouseholdId, KitchenNoteId, MemberId } from "./Ids.ts"
import { Locale } from "./Locale.ts"
import { AggregateVersion } from "./Version.ts"

const Label = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(80))
const Kcal = Schema.Finite.check(Schema.isBetween({ minimum: 500, maximum: 10_000 }))

/** A group of people who plan, shop for and eat meals together. */
export const Household = Schema.Struct({
  id: HouseholdId,
  name: Label,
  version: AggregateVersion
})
export type Household = typeof Household.Type

export const Theme = Schema.Literals(["light", "dark", "prettyPink"])
export type Theme = typeof Theme.Type

/**
 * Foods a Member must avoid or would rather not eat. Allergies are visible to the Household,
 * because whoever cooks for that Member needs them.
 */
export const FoodConstraints = Schema.Struct({
  allergies: Schema.Array(Label),
  dislikes: Schema.Array(Label)
})
export type FoodConstraints = typeof FoodConstraints.Type

/**
 * What the Household can see of a Member. It has no body data: that lives only in
 * `MemberPrivateData`, which no Household-visible type contains.
 */
export const MemberProfile = Schema.Struct({
  id: MemberId,
  householdId: HouseholdId,
  displayName: Label,
  locale: Locale,
  theme: Theme,
  food: FoodConstraints,
  dailyKcalTarget: Schema.OptionFromNullOr(Kcal)
})
export type MemberProfile = typeof MemberProfile.Type

/**
 * What only the Member themselves can see: the body data they opted in to share for an energy
 * estimate, and a target they set themselves, which replaces the estimate. Never logged, and
 * never in a prompt except in that Member's own turns.
 */
export const MemberPrivateData = Schema.Struct({
  memberId: MemberId,
  body: Schema.OptionFromNullOr(BodyProfile),
  dailyKcalOverride: Schema.OptionFromNullOr(Kcal)
}).pipe(Schema.brand("MemberPrivateData"))
export type MemberPrivateData = typeof MemberPrivateData.Type

/** A goal the Household wants its meals to meet. */
export const HouseholdTarget = Schema.TaggedUnion({
  DailyEnergy: { kcal: Kcal },
  DailyProtein: { grams: Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: 500 })) },
  WeeklyBudget: { uah: Schema.Finite.check(Schema.isGreaterThan(0)) }
})
export type HouseholdTarget = typeof HouseholdTarget.Type

/** A lasting fact about a Household's kitchen or tastes that shapes future suggestions. */
export const KitchenNote = Schema.Struct({
  id: KitchenNoteId,
  householdId: HouseholdId,
  text: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(500)),
  authorId: MemberId,
  version: AggregateVersion
})
export type KitchenNote = typeof KitchenNote.Type
