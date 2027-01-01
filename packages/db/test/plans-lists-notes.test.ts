import { assert, describe, layer } from "@effect/vitest"
import {
  AggregateVersion,
  Eaters,
  everyone,
  HouseholdId,
  type MealSlot,
  type RevisionConflict,
  MemberId,
  MondayDate,
  RecipeContent,
  ShoppingListItem
} from "@refood/domain"
import { Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  NotFound,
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
    lines.map(([name, quantity], index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      name,
      amount: { quantity, unit: "g" },
      checked: false,
      source: "plan"
    }))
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

const inApp = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" })

/** Runs `effect` as one agent turn: opens a checkpoint, runs, closes it and returns its id. */
const turn = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const checkpoints = yield* CheckpointRepository
    const id = yield* checkpoints.open
    const result = yield* Effect.provideService(effect, ChangeContext, { checkpoint: Option.some(id), origin: "chef" })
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

    it.effect("a slot is for everyone or for the Household's own live Members, and undo restores who", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const partner = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b21")
        const gone = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b22")
        yield* sql`
          INSERT INTO members (id, household_id, oidc_subject, display_name, locale, left_at)
          VALUES (${partner}, ${home.householdId}, 'subject-partner', 'Partner', 'uk', NULL),
            (${gone}, ${home.householdId}, 'subject-gone', 'Gone', 'uk', now())
        `
        const week = Schema.decodeUnknownSync(MondayDate)("2027-05-03")
        yield* as(
          home,
          Effect.gen(function* () {
            const plans = yield* PlanRepository
            const checkpoints = yield* CheckpointRepository
            const plan = yield* inApp(plans.create(week))
            const shared = yield* inApp(
              plans.addSlot(plan.id, { day: 1, meal: "breakfast", recipeId: Option.none(), servings: 2 })
            )
            assert.deepStrictEqual(shared.eatenBy, everyone)
            const forPartner = Eaters.cases.Members.make({ memberIds: [partner] })
            const eggs = yield* inApp(
              plans.addSlot(plan.id, {
                day: 1,
                meal: "breakfast",
                recipeId: Option.none(),
                servings: 1,
                eatenBy: forPartner
              })
            )
            assert.deepStrictEqual(eggs.eatenBy, forPartner)
            for (const memberIds of [[gone], [neighbour.memberId], [partner, gone]]) {
              const refused = yield* Effect.flip(
                inApp(
                  plans.addSlot(plan.id, {
                    day: 2,
                    meal: "lunch",
                    recipeId: Option.none(),
                    servings: 1,
                    eatenBy: Eaters.cases.Members.make({ memberIds })
                  })
                )
              )
              assert.deepStrictEqual(refused, new NotFound({ kind: "Member" }))
            }

            const { id } = yield* turn(
              plans.updateSlot(shared.id, shared.version, {
                day: 1,
                meal: "breakfast",
                recipeId: Option.none(),
                servings: 1,
                eatenBy: Eaters.cases.Members.make({ memberIds: [home.memberId] })
              })
            )
            const eaters = (found: Option.Option<{ readonly slots: readonly MealSlot[] }>) =>
              Option.map(found, ({ slots }) => [
                slots.find((slot) => slot.id === shared.id)?.eatenBy,
                slots.find((slot) => slot.id === eggs.id)?.eatenBy
              ])
            assert.deepStrictEqual(
              eaters(yield* plans.forWeek(week)),
              Option.some([Eaters.cases.Members.make({ memberIds: [home.memberId] }), forPartner])
            )
            // A change that leaves Eaters out keeps them.
            const kept = yield* inApp(
              plans.updateSlot(eggs.id, eggs.version, {
                day: 1,
                meal: "breakfast",
                recipeId: Option.none(),
                servings: 2
              })
            )
            assert.deepStrictEqual(kept.eatenBy, forPartner)
            yield* inApp(
              plans.updateSlot(kept.id, kept.version, {
                day: 1,
                meal: "breakfast",
                recipeId: Option.none(),
                servings: 1
              })
            )
            yield* checkpoints.undo(id)
            assert.deepStrictEqual(eaters(yield* plans.forWeek(week)), Option.some([everyone, forPartner]))
          })
        )
      })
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
          const before = (yield* households.current).household
          const { id } = yield* turn(households.rename(before.version, "Кухня на Подолі"))
          assert.strictEqual((yield* households.current).household.name, "Кухня на Подолі")
          yield* checkpoints.undo(id)
          assert.strictEqual((yield* households.current).household.name, before.name)
        })
      )
    )

    it.effect("lists only the Household's own checkpoints that changed something, newest first", () =>
      Effect.gen(function* () {
        const written = yield* as(
          home,
          Effect.gen(function* () {
            const notes = yield* KitchenNoteRepository
            const checkpoints = yield* CheckpointRepository
            yield* turn(Effect.void)
            const { id, result } = yield* turn(notes.create("Духовка гріє зліва"))
            const recent = yield* checkpoints.recent(1)
            assert.deepStrictEqual(
              recent.map((summary) => summary.id),
              [id]
            )
            const summary = yield* checkpoints.summary(id)
            assert.deepStrictEqual(summary.changes, [{ kind: "KitchenNote", id: result.id }])
            assert.strictEqual(summary.state, "Closed")
            assert.isFalse(summary.changesCart)
            return id
          })
        )
        yield* as(
          neighbour,
          Effect.gen(function* () {
            const checkpoints = yield* CheckpointRepository
            const theirs = yield* checkpoints.recent(100)
            assert.notInclude(
              theirs.map((summary) => summary.id),
              written
            )
            assert.strictEqual((yield* Effect.flip(checkpoints.summary(written)))._tag, "NotFound")
          })
        )
      })
    )

    it.effect("another Household can read or change none of the plans, slots, lists or notes", () =>
      Effect.gen(function* () {
        const week = Schema.decodeUnknownSync(MondayDate)("2027-03-01")
        const owned = yield* as(
          home,
          Effect.gen(function* () {
            const plans = yield* PlanRepository
            const lists = yield* ShoppingListRepository
            const notes = yield* KitchenNoteRepository
            const plan = yield* inApp(plans.create(week))
            const slot = yield* inApp(
              plans.addSlot(plan.id, { day: 1, meal: "lunch", recipeId: Option.none(), servings: 2 })
            )
            const list = yield* inApp(lists.create(Option.some(plan.id), items(["Цибуля", 200])))
            const note = yield* inApp(notes.create("Ножі в лівій шухляді"))
            return { plan, slot, list, note }
          })
        )
        const slotInput = { day: 2, meal: "dinner" as const, recipeId: Option.none(), servings: 2 }
        const refusals = yield* as(
          neighbour,
          Effect.gen(function* () {
            const plans = yield* PlanRepository
            const lists = yield* ShoppingListRepository
            const notes = yield* KitchenNoteRepository
            assert.isTrue(Option.isNone(yield* plans.forWeek(week)))
            assert.isTrue(Option.isNone(yield* lists.forPlan(owned.plan.id)))
            const tag = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
              Effect.map(Effect.flip(inApp(effect)), (error) => error._tag)
            return yield* Effect.all({
              removePlan: tag(plans.remove(owned.plan.id, owned.plan.version)),
              addSlot: tag(plans.addSlot(owned.plan.id, slotInput)),
              updateSlot: tag(plans.updateSlot(owned.slot.id, owned.slot.version, slotInput)),
              removeSlot: tag(plans.removeSlot(owned.slot.id, owned.slot.version)),
              getList: tag(lists.get(owned.list.id)),
              createList: tag(lists.create(Option.some(owned.plan.id), items())),
              setItems: tag(lists.setItems(owned.list.id, owned.list.version, items())),
              removeList: tag(lists.remove(owned.list.id, owned.list.version)),
              updateNote: tag(notes.update(owned.note.id, owned.note.version, "інше"))
            })
          })
        )
        for (const [operation, result] of Object.entries(refusals)) {
          assert.strictEqual(result, "NotFound", operation)
        }
        // Nothing the neighbour tried changed anything.
        yield* as(
          home,
          Effect.gen(function* () {
            const plan = yield* Effect.flatMap((yield* PlanRepository).forWeek(week), (found) =>
              Effect.fromOption(found)
            )
            assert.deepStrictEqual(
              plan.slots.map((slot) => slot.version),
              [owned.slot.version]
            )
            const list = yield* (yield* ShoppingListRepository).get(owned.list.id)
            assert.deepStrictEqual(list.items, owned.list.items)
          })
        )
      })
    )

    it.effect("undo after a later change to any kind of aggregate changes nothing", () =>
      as(
        home,
        Effect.gen(function* () {
          const plans = yield* PlanRepository
          const lists = yield* ShoppingListRepository
          const notes = yield* KitchenNoteRepository
          const households = yield* HouseholdRepository
          const checkpoints = yield* CheckpointRepository
          const week = Schema.decodeUnknownSync(MondayDate)("2027-01-11")
          const plan = yield* inApp(plans.create(week))
          const slot = yield* inApp(
            plans.addSlot(plan.id, { day: 3, meal: "dinner", recipeId: Option.none(), servings: 2 })
          )
          const list = yield* inApp(lists.create(Option.none(), items(["Морква", 300])))
          const note = yield* inApp(notes.create("Чайник протікає"))
          const household = (yield* households.current).household

          interface Case {
            readonly kind: string
            readonly change: Effect.Effect<
              { readonly version: AggregateVersion },
              NotFound | RevisionConflict,
              ChangeContext | HouseholdScope
            >
            readonly later: (
              version: AggregateVersion
            ) => Effect.Effect<
              { readonly version: AggregateVersion },
              NotFound | RevisionConflict,
              ChangeContext | HouseholdScope
            >
          }
          const cases: readonly Case[] = [
            {
              kind: "KitchenNote",
              change: notes.update(note.id, note.version, "Чайник замінили"),
              later: (version: AggregateVersion) => notes.update(note.id, version, "Новий чайник")
            },
            {
              kind: "MealSlot",
              change: plans.updateSlot(slot.id, slot.version, {
                day: 3,
                meal: "dinner",
                recipeId: Option.none(),
                servings: 4
              }),
              later: (version: AggregateVersion) =>
                plans.updateSlot(slot.id, version, { day: 3, meal: "dinner", recipeId: Option.none(), servings: 6 })
            },
            {
              kind: "ShoppingList",
              change: lists.setItems(list.id, list.version, items(["Морква", 500])),
              later: (version: AggregateVersion) => lists.setItems(list.id, version, items(["Морква", 700]))
            },
            {
              kind: "Household",
              change: households.rename(household.version, "Кухня"),
              later: (version: AggregateVersion) => households.rename(version, "Кухня на Оболоні")
            }
          ]
          for (const { kind, change, later } of cases) {
            const { id, result } = yield* turn(change)
            yield* inApp(later(result.version))
            const refused = yield* Effect.flip(checkpoints.undo(id))
            assert.strictEqual(refused._tag, "UndoConflict", kind)
            assert.strictEqual(yield* checkpoints.state(id), "Closed", kind)
          }

          const { id: removal } = yield* turn(plans.remove(plan.id, plan.version))
          yield* inApp(plans.create(week))
          // A new plan for that week since the delete: bringing the old one back would make two.
          const refused = yield* Effect.flip(checkpoints.undo(removal))
          assert.strictEqual(refused._tag, "UndoConflict")
          assert.strictEqual(yield* checkpoints.state(removal), "Closed")
        })
      )
    )
  })
})
