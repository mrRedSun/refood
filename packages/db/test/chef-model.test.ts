import { assert, describe, layer } from "@effect/vitest"
import { type ChefModelChoice, ChefModelSource, HouseholdId, MemberId } from "@refood/domain"
import { Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { ChefModelRepository, ChefModelRepositoryLive, ChefModelSourceLive, HouseholdScope } from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const scope = (household: string, member: string) => ({
  householdId: HouseholdId.make(`0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2e${household}`),
  memberId: MemberId.make(`0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2e${member}`)
})

const olena = scope("01", "11")
const taras = scope("01", "12")
const gone = scope("01", "13")
const iryna = scope("02", "21")

const services = Layer.mergeAll(ChefModelRepositoryLive, ChefModelSourceLive).pipe(Layer.provideMerge(TestDatabase))

const household = (id: HouseholdId, created: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`INSERT INTO households (id, name, created_at) VALUES (${id}, 'Household', ${created})`
  })

const member = (of: typeof olena, left: string | null = null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`
      INSERT INTO members (id, household_id, oidc_subject, display_name, locale, left_at)
      VALUES (${of.memberId}, ${of.householdId}, ${of.memberId}, 'Member', 'uk', ${left})
    `
  })

const chosenBy = (who: typeof olena) =>
  Effect.flatMap(ChefModelRepository, (models) => models.chosen).pipe(Effect.provideService(HouseholdScope, who))

const chooseBy = (who: typeof olena, choice: Option.Option<ChefModelChoice>) =>
  Effect.flatMap(ChefModelRepository, (models) => models.choose(choice)).pipe(
    Effect.provideService(HouseholdScope, who)
  )

const forTheChef = Effect.flatMap(ChefModelSource, (source) => source.chosen)

const opus = Option.some<ChefModelChoice>({ model: "claude-opus-5-6", effort: "xhigh" })

describe.skipIf(!hasTestDatabase)("the chef's model", () => {
  layer(services)((it) => {
    it.effect("is read and changed by the first Household's Members alone", () =>
      Effect.gen(function* () {
        // The second Household is written first: age is what counts, not the order of the rows.
        yield* household(iryna.householdId, "2026-02-01T00:00:00Z")
        yield* household(olena.householdId, "2026-01-01T00:00:00Z")
        yield* member(olena)
        yield* member(taras)
        yield* member(gone, "2026-03-01T00:00:00Z")
        yield* member(iryna)

        assert.deepStrictEqual(yield* chosenBy(olena), Option.none())
        assert.deepStrictEqual(yield* forTheChef, Option.none())

        yield* chooseBy(olena, opus)
        assert.deepStrictEqual(yield* chosenBy(taras), opus)
        assert.deepStrictEqual(yield* forTheChef, opus)

        // Another Household, someone who left, and a Member claiming the first Household as theirs.
        const claiming = { memberId: iryna.memberId, householdId: olena.householdId }
        const low = Option.some<ChefModelChoice>({ model: null, effort: "low" })
        for (const who of [iryna, gone, claiming]) {
          assert.strictEqual((yield* Effect.flip(chosenBy(who)))._tag, "ChefModelForbidden")
          assert.strictEqual((yield* Effect.flip(chooseBy(who, low)))._tag, "ChefModelForbidden")
          assert.strictEqual((yield* Effect.flip(chooseBy(who, Option.none())))._tag, "ChefModelForbidden")
        }
        assert.deepStrictEqual(yield* forTheChef, opus)

        yield* chooseBy(taras, low)
        assert.deepStrictEqual(yield* forTheChef, low)
        yield* chooseBy(taras, Option.none())
        assert.deepStrictEqual(yield* forTheChef, Option.none())
      })
    )

    it.effect("never passes to another Household when the first is deleted", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE households SET deleted_at = now() WHERE id = ${olena.householdId}`
        assert.strictEqual((yield* Effect.flip(chosenBy(iryna)))._tag, "ChefModelForbidden")
      })
    )
  })
})
