import { assert, describe, layer } from "@effect/vitest"
import { HouseholdId, MediaId, MemberId, RecipeContent, type RecipeImage } from "@refood/domain"
import { Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  CheckpointRepository,
  CheckpointRepositoryLive,
  HouseholdScope,
  makeMediaRepository,
  RecipeRepository,
  RecipeRepositoryLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b01"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b11")
}
const neighbourId = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b02")
const mediaId = MediaId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b21")

const content = Schema.decodeUnknownSync(RecipeContent)({
  title: "Борщ",
  locale: "uk",
  servings: 4,
  ingredients: [],
  steps: []
})
const image: RecipeImage = {
  mediaId,
  source: "upload",
  license: "uploaded",
  sourceUrl: Option.none(),
  author: Option.none()
}

const scoped = Layer.mergeAll(RecipeRepositoryLive, CheckpointRepositoryLive).pipe(
  Layer.provideMerge(Layer.succeed(HouseholdScope, home))
)

const inApp = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" })

describe.skipIf(!hasTestDatabase)("media and Recipe photos", () => {
  layer(TestDatabase)((it) => {
    it.effect("set up a Household", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO households (id, name) VALUES (${home.householdId}, 'Household')`
        yield* sql`INSERT INTO households (id, name) VALUES (${neighbourId}, 'Household')`
        yield* sql`
          INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
          VALUES (${home.memberId}, ${home.householdId}, 'subject-media', 'Member', 'uk')
        `
      })
    )

    it.effect("an image belongs to one Household", () =>
      Effect.gen(function* () {
        const own = yield* makeMediaRepository.pipe(Effect.provideService(HouseholdScope, home))
        const other = yield* makeMediaRepository.pipe(
          Effect.provideService(HouseholdScope, { ...home, householdId: neighbourId })
        )
        yield* own.add(mediaId, 10)
        assert.isTrue(yield* own.has(mediaId))
        assert.isFalse(yield* other.has(mediaId))
        yield* other.remove(mediaId)
        assert.isTrue(yield* own.has(mediaId))
      })
    )

    it.effect("a photo is a revision, stays through edits, and undo takes it back", () =>
      Effect.gen(function* () {
        const recipes = yield* RecipeRepository
        const checkpoints = yield* CheckpointRepository
        const created = yield* inApp(recipes.create(content))
        const turn = yield* checkpoints.open
        const pictured = yield* recipes
          .revise(created.id, created.revisionId, content, Option.some(image))
          .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.some(turn), origin: "chef" }))
        assert.strictEqual(pictured.revisionNumber, 2)
        assert.deepStrictEqual(pictured.image, Option.some(image))
        yield* checkpoints.close(turn, Option.none())

        yield* checkpoints.undo(turn)
        const undone = yield* recipes.get(created.id)
        assert.isTrue(Option.isNone(undone.image))

        const again = yield* inApp(recipes.revise(created.id, undone.revisionId, content, Option.some(image)))
        const edited = yield* inApp(recipes.revise(created.id, again.revisionId, content))
        assert.deepStrictEqual(edited.image, Option.some(image))
        const history = yield* recipes.history(created.id)
        assert.deepStrictEqual(
          history.map((revision) => Option.isSome(revision.image)),
          [false, true, false, true, true]
        )
      }).pipe(Effect.provide(scoped))
    )
  })
})
