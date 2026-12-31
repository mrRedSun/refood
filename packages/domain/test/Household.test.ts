import { assert, describe, expectTypeOf, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { type BodyProfile, HouseholdTarget, type MemberPrivateData, MemberProfile } from "../src/index.ts"

describe("body data privacy", () => {
  it("keeps body data out of the Household-visible profile", () => {
    expectTypeOf<MemberProfile>().not.toHaveProperty("body")
    expectTypeOf<MemberPrivateData>().not.toExtend<MemberProfile>()
    expectTypeOf<BodyProfile>().not.toExtend<MemberProfile>()
    expectTypeOf<MemberPrivateData["body"]>().toExtend<object>()
  })

  it.effect("drops body fields when a Member profile is decoded", () =>
    Effect.gen(function* () {
      const profile = yield* Schema.decodeUnknownEffect(MemberProfile)({
        id: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a55",
        householdId: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a56",
        displayName: "Оля",
        locale: "uk",
        theme: "prettyPink",
        food: { allergies: ["Горіхи"], dislikes: [] },
        dailyKcalTarget: null,
        body: { weightKg: 60 }
      })
      assert.isFalse("body" in profile)
    })
  )

  it.effect("drops body fields when an object that carries them is encoded as a profile", () =>
    Effect.gen(function* () {
      const profile = yield* Schema.decodeUnknownEffect(MemberProfile)({
        id: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a55",
        householdId: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a56",
        displayName: "Оля",
        locale: "uk",
        theme: "prettyPink",
        food: { allergies: [], dislikes: [] },
        dailyKcalTarget: null
      })
      // TypeScript lets an object with extra fields be passed where a profile is expected.
      const withBody: MemberProfile = Object.assign({}, profile, { body: { weightKg: 60 } })
      const encoded = yield* Schema.encodeEffect(MemberProfile)(withBody)
      assert.isFalse("body" in encoded)
    })
  )
})

describe("HouseholdTarget", () => {
  it.effect("rejects an energy target outside a plausible range", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Schema.decodeUnknownEffect(HouseholdTarget)({ _tag: "DailyEnergy", kcal: 50 }))
      assert.strictEqual(error._tag, "SchemaError")
    })
  )
})
