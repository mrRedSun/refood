import { assert, describe, layer } from "@effect/vitest"
import { AvatarId, HouseholdId, MemberId } from "@refood/domain"
import { Effect, Option } from "effect"
import { SqlClient } from "effect/sql"
import { AvatarRepository, AvatarRepositoryLive } from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2d01")
const neighbour = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2d02")
const olena = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2d11")
const taras = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2d12")
const sam = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2d13")
const first = AvatarId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2d21")
const second = AvatarId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2d22")

describe.skipIf(!hasTestDatabase)("profile pictures", () => {
  layer(TestDatabase)((it) => {
    it.effect("belong to a Member, show to their Household, and go with their account", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const avatars = yield* AvatarRepository
        yield* sql`INSERT INTO households (id, name) VALUES (${home}, 'Home'), (${neighbour}, 'Neighbour')`
        for (const [id, household] of [
          [olena, home],
          [taras, home],
          [sam, neighbour]
        ] as const) {
          yield* sql`
            INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
            VALUES (${id}, ${household}, ${`subject-${id}`}, 'Member', 'uk')
          `
        }

        assert.deepStrictEqual(yield* avatars.replace(olena, first), Option.none())
        assert.deepStrictEqual(yield* avatars.replace(olena, second), Option.some(first))
        assert.deepStrictEqual(yield* avatars.visibleTo(taras), [{ memberId: olena, avatarId: second }])
        assert.deepStrictEqual(yield* avatars.ownerFor(taras, second), Option.some(olena))
        assert.deepStrictEqual(yield* avatars.ownerFor(taras, first), Option.none())
        assert.deepStrictEqual(yield* avatars.ownerFor(sam, second), Option.none())
        assert.deepStrictEqual(yield* avatars.visibleTo(sam), [])

        yield* sql`UPDATE members SET left_at = now() WHERE id = ${olena}`
        assert.deepStrictEqual(yield* avatars.ownerFor(taras, second), Option.none())
        assert.deepStrictEqual(yield* avatars.ownerFor(olena, second), Option.some(olena))

        yield* sql`DELETE FROM members WHERE id = ${olena}`
        assert.deepStrictEqual([...(yield* avatars.all)], [])
        assert.deepStrictEqual(yield* avatars.remove(taras), Option.none())
      }).pipe(Effect.provide(AvatarRepositoryLive))
    )
  })
})
