import { Option, Schema } from "effect"

/**
 * How active a Member is, with the usual multipliers of resting energy: 1.2 sedentary, 1.375
 * lightly active, 1.55 moderately active, 1.725 very active, 1.9 extremely active.
 */
export const ActivityLevel = Schema.Literals(["sedentary", "light", "moderate", "active", "veryActive"])
export type ActivityLevel = typeof ActivityLevel.Type

const activityFactor: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  veryActive: 1.9
}

/**
 * What a Member opts in to share for an energy estimate. It is private to that Member: the
 * Household sees only the resulting target, and logs never carry these values. The opt-in text
 * says the estimate is for adults who are not pregnant or breastfeeding, so no pregnancy field is
 * stored.
 */
export const BodyProfile = Schema.Struct({
  sex: Schema.Literals(["female", "male"]),
  ageYears: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 120 })),
  weightKg: Schema.Finite.check(Schema.isBetween({ minimum: 2, maximum: 400 })),
  heightCm: Schema.Finite.check(Schema.isBetween({ minimum: 40, maximum: 260 })),
  activity: ActivityLevel
})
export type BodyProfile = typeof BodyProfile.Type

/** The age from which the Mifflin-St Jeor equation applies. */
export const adultAge = 18

/**
 * The Member's estimated daily energy need, or why there is none: they have not opted in, or they
 * are under 18, since Mifflin-St Jeor was derived for adults. Without an estimate a Member can
 * still enter a target themselves.
 */
export const EnergyEstimate = Schema.TaggedUnion({
  Estimated: { restingKcal: Schema.Finite, dailyKcal: Schema.Finite },
  NotEstimated: { reason: Schema.Literals(["notOptedIn", "underage"]) }
})
export type EnergyEstimate = typeof EnergyEstimate.Type

/**
 * Resting energy by Mifflin-St Jeor: 10 × weight in kg + 6.25 × height in cm − 5 × age in years,
 * plus 5 for men or minus 161 for women. Daily energy (TDEE) is that times the activity factor.
 */
export const estimateEnergy = (profile: Option.Option<BodyProfile>): EnergyEstimate => {
  if (Option.isNone(profile)) {
    return EnergyEstimate.cases.NotEstimated.make({ reason: "notOptedIn" })
  }
  const body = profile.value
  if (body.ageYears < adultAge) {
    return EnergyEstimate.cases.NotEstimated.make({ reason: "underage" })
  }
  const sexTerm = body.sex === "male" ? 5 : -161
  const restingKcal = 10 * body.weightKg + 6.25 * body.heightCm - 5 * body.ageYears + sexTerm
  return EnergyEstimate.cases.Estimated.make({
    restingKcal,
    dailyKcal: restingKcal * activityFactor[body.activity]
  })
}
