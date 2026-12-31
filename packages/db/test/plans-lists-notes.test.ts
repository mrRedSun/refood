import { assert, describe, layer } from "@effect/vitest"
import { AggregateVersion, HouseholdId, MemberId, MondayDate, RecipeContent, ShoppingListItem } from "@refood/domain"
import { Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  CheckpointRepository,
  CheckpointRepositoryLive,
  HouseholdRepository,
  HouseholdRepositoryLive,
  HouseholdScope,
  KitchenNoteRepository,
  KitchenNoteRepositoryLive,
  PlanRepository,
  PlanRepositoryLive,
  RecipeRepository,
  RecipeRepositoryLive,
  ShoppingListRepository,
  ShoppingListRepositoryLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b01"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b11")
}
const neighbour = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b02"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b12")
}

const v = (version: number) => AggregateVersion.make(version)
const monday = Schema.decodeUnknownSync(MondayDate)("2026-12-28")
const items = (...lines: (readonly [string, number])[]) =>
  Schema.decodeUnknownSync(Schema.Array(ShoppingListItem))(
    lines.map(([name, quantity]) => ({ name, amount: { quantity, unit: "g" } }))
  )
const borshch = Schema.decodeUnknownSync(RecipeContent)({
  title: "Борщ",
  locale: "uk",
  servings: 4,
  ingredients: [],
  steps: []
})

const as = <A, E, R>(who: typeof home, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(
        RecipeRepositoryLive,
        CheckpointRepositoryLive,
        KitchenNoteRepositoryLive,
        PlanRepositoryLive,
        ShoppingListRepositoryLive,
        HouseholdRepositoryLive
      ).pipe(Layer.provideMerge(Layer.succeed(HouseholdScope, who)))
    )
  )

const inApp = Effect.provideService(ChangeContext, { checkpoint: Option.none() })

/** Runs `effect` as one agent turn: opens a checkpoint, runs, closes it and returns its id. */
const turn = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const checkpoints = yield* CheckpointRepository
    const id = yield* checkpoints.open
    const result = yield* Effect.provideService(effect, ChangeContext, { checkpoint: Option.some(id) })
    yield* checkpoints.close(id, Option.none())
    return { id, result }
  })

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  for (const who of [home, neighbour]) {
    yield* sql`INSERT INTO households (id, name) VALUES (${who.householdId}, 'Household')`
    yield* sql`
      INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
      VALUES (${who.memberId}, ${who.householdId}, ${`subject-${who.memberId}`}, 'Member', 'uk')
    `
  }
})

describe.skipIf(!hasTestDatabase)("KitchenNote, WeeklyPlan, MealSlot, ShoppingList and Household repositories", () => {
  layer(TestDatabase)((it) => {
    it.effect("set up two Households", () => seed)

    it.effect("undo of a turn that edited and deleted KitchenNotes puts them back", () =>
      as(
        home,
        Effect.gen(function* () {
          const notes = yield* KitchenNoteRepository
          const checkpoints = yield* CheckpointRepository
          const first = yield* inApp(notes.create("Без часнику для Олі"))
          const second = yield* inApp(notes.create("Кінза тільки окремо"))
          yield* turn(
            Effect.gen(function* () {
              yield* notes.update(first.id, first.version, "Без часнику і цибулі для Олі")
              yield* notes.remove(second.id, second.version)
              yield* notes.create("Дітям не гостре")
            })
          ).pipe(Effect.flatMap(({ id }) => checkpoints.undo(id)))
          const after = yield* notes.list
          assert.deepStrictEqual(
            after.map((note) => note.text),
            ["Без часнику для Олі", "Кінза тільки окремо"]
          )
          assert.isTrue(after.every((note) => note.version > 0))
        })
      )
    )

    it.effect("a stale version is a conflict and another Household's note is not found", () =>
      Effect.gen(function* () {
        const note = yield* as(
          home,
          Effect.gen(function* () {
            const notes = yield* KitchenNoteRepository
            const created = yield* inApp(notes.create("Сіль крупна"))
            yield* inApp(notes.update(created.id, created.version, "Сіль крупна, морська"))
            const stale = yield* Effect.flip(inApp(notes.update(created.id, created.version, "інше")))
            assert.strictEqual(stale._tag, "RevisionConflict")
            return created
          })
        )
        const missing = yield* as(
          neighbour,
          Effect.gen(function* () {
            const notes = yield* KitchenNoteRepository
            assert.strictEqual((yield* notes.list).length, 0)
            return yield* Effect.flip(inApp(notes.remove(note.id, v(1))))
          })
        )
        assert.strictEqual(missing._tag, "NotFound")
      })
    )

    it.effect("one plan per week, slots name only the Household's own Recipes, and undo removes added slots", () =>
      Effect.gen(function* () {
        const foreign = yield* as(
          neighbour,
          Effect.flatMap(RecipeRepository, (recipes) => inApp(recipes.create(borshch)))
        )
        yield* as(
          home,
          Effect.gen(function* () {
            const plans = yield* PlanRepository
            const recipes = yield* RecipeRepository
            const checkpoints = yield* CheckpointRepository
            const plan = yield* inApp(plans.create(monday))
            assert.strictEqual((yield* Effect.flip(inApp(plans.create(monday))))._tag, "AlreadyExists")

            const own = yield* inApp(recipes.create(borshch))
            const dinner = yield* inApp(
              plans.addSlot(plan.id, { day: 0, meal: "dinner", recipeId: Option.some(own.id), servings: 4 })
            )
            const refused = yield* Effect.flip(
              inApp(plans.addSlot(plan.id, { day: 1, meal: "dinner", recipeId: Option.some(foreign.id), servings: 2 }))
            )
            assert.strictEqual(refused._tag, "NotFound")

            const { id } = yield* turn(
              Effect.gen(function* () {
                yield* plans.addSlot(plan.id, { day: 2, meal: "lunch", recipeId: Option.none(), servings: 2 })
                yield* plans.addSlot(plan.id, { day: 0, meal: "breakfast", recipeId: Option.none(), servings: 2 })
                yield* plans.updateSlot(dinner.id, dinner.version, {
                  day: 0,
                  meal: "dinner",
                  recipeId: Option.some(own.id),
                  servings: 6
                })
              })
            )
            const during = yield* plans.forWeek(monday)
            assert.deepStrictEqual(
              Option.map(during, ({ slots }) =>
                slots.map((slot) => `${String(slot.day)}:${slot.meal}:${String(slot.servings)}`)
              ),
              Option.some(["0:breakfast:2", "0:dinner:6", "2:lunch:2"])
            )
            yield* checkpoints.undo(id)
            const after = yield* plans.forWeek(monday)
            assert.deepStrictEqual(
              Option.map(after, ({ slots }) =>
                slots.map((slot) => `${String(slot.day)}:${slot.meal}:${String(slot.servings)}`)
              ),
              Option.some(["0:dinner:4"])
            )
          })
        )
      })
    )

    it.effect("undo of a deleted plan brings it back with its slots", () =>
      as(
        home,
        Effect.gen(function* () {
          const plans = yield* PlanRepository
          const checkpoints = yield* CheckpointRepository
          const current = yield* Effect.flatMap(plans.forWeek(monday), (found) => Effect.fromOption(found))
          const { id } = yield* turn(plans.remove(current.plan.id, current.plan.version))
          assert.isTrue(Option.isNone(yield* plans.forWeek(monday)))
          yield* checkpoints.undo(id)
          const back = yield* Effect.flatMap(plans.forWeek(monday), (found) => Effect.fromOption(found))
          assert.strictEqual(back.slots.length, current.slots.length)
        })
      )
    )

    it.effect("undo of two item changes in one turn restores the list as it was", () =>
      as(
        home,
        Effect.gen(function* () {
          const lists = yield* ShoppingListRepository
          const plans = yield* PlanRepository
          const checkpoints = yield* CheckpointRepository
          const plan = yield* Effect.flatMap(plans.forWeek(monday), (found) => Effect.fromOption(found))
          const list = yield* inApp(lists.create(Option.some(plan.plan.id), items(["Буряк", 400])))
          const { id } = yield* turn(
            Effect.gen(function* () {
              const once = yield* lists.setItems(list.id, list.version, items(["Буряк", 400], ["Капуста", 300]))
              yield* lists.setItems(list.id, once.version, items(["Буряк", 800], ["Капуста", 300]))
            })
          )
          yield* checkpoints.undo(id)
          const after = yield* Effect.flatMap(lists.forPlan(plan.plan.id), (found) => Effect.fromOption(found))
          assert.deepStrictEqual(after.items, items(["Буряк", 400]))
          assert.strictEqual(after.version, v(3))
          const stale = yield* Effect.flip(inApp(lists.setItems(list.id, list.version, items())))
          assert.strictEqual(stale._tag, "RevisionConflict")
        })
      )
    )

    it.effect("renaming the Household is versioned and undoable", () =>
      as(
        home,
        Effect.gen(function* () {
          const households = yield* HouseholdRepository
          const checkpoints = yield* CheckpointRepository
          const before = yield* households.get
          const { id } = yield* turn(households.rename(before.version, "Кухня на Подолі"))
          assert.strictEqual((yield* households.get).name, "Кухня на Подолі")
          yield* checkpoints.undo(id)
          assert.strictEqual((yield* households.get).name, before.name)
        })
      )
    )
  })
})
