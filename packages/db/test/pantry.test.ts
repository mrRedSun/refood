import { assert, describe, layer } from "@effect/vitest"
import { HouseholdId, MemberId, PantryChange, type PantryItem, type PantryItemChange } from "@refood/domain"
import { Effect, Layer, Option, Result, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  CheckpointRepository,
  CheckpointRepositoryLive,
  HouseholdScope,
  PantryRepository,
  PantryRepositoryLive,
  purgeExpired
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2d01"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2d11")
}
const neighbour = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2d02"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2d12")
}

const as = <A, E, R>(who: typeof home, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(PantryRepositoryLive, CheckpointRepositoryLive).pipe(
        Layer.provideMerge(Layer.succeed(HouseholdScope, who))
      )
    )
  )

const decode = Schema.decodeUnknownSync(PantryChange)
const add = (name: string, quantity: number, unit: string) =>
  decode({ _tag: "Add", name, stock: { _tag: "Measured", amount: { quantity, unit } } })
const staple = (name: string) => decode({ _tag: "Add", name, stock: { _tag: "Staple", level: "onHand" } })
const on = (item: PantryItem, change: Readonly<Record<string, unknown>>) =>
  decode({ itemId: item.id, version: item.version, ...change })
const useUp = (item: PantryItem) => on(item, { _tag: "Use", used: { _tag: "All" } })

const inApp = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" })

/** Applies `changes` as one checkpoint and closes it. */
const turn = (...changes: readonly PantryChange[]) =>
  Effect.gen(function* () {
    const checkpoints = yield* CheckpointRepository
    const pantry = yield* PantryRepository
    const id = yield* checkpoints.open
    const result = yield* Effect.provideService(pantry.apply(changes), ChangeContext, {
      checkpoint: Option.some(id),
      origin: "chef"
    })
    yield* checkpoints.close(id, Option.none())
    return { id, ...result }
  })

const stockOf = (item: PantryItem): string =>
  item.stock._tag === "Staple" ? item.stock.level : `${String(item.stock.amount.quantity)} ${item.stock.amount.unit}`
const listed = (items: readonly PantryItem[]) => items.map((item) => [item.name, stockOf(item)])
const named = (items: readonly PantryItem[], name: string): PantryItem => {
  const found = items.find((item) => item.name === name)
  assert.isDefined(found)
  return found
}
const kinds = (changed: readonly PantryItemChange[]) => changed.map((change) => change._tag)

const clear = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`DELETE FROM pantry_items`
})

const current = Effect.flatMap(PantryRepository, (pantry) => pantry.list)

describe.skipIf(!hasTestDatabase)("PantryRepository", () => {
  layer(TestDatabase)((it) => {
    it.effect("set up two Households", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        for (const who of [home, neighbour]) {
          yield* sql`INSERT INTO households (id, name) VALUES (${who.householdId}, 'Household')`
          yield* sql`
            INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
            VALUES (${who.memberId}, ${who.householdId}, ${`subject-${who.memberId}`}, 'Member', 'uk')
          `
        }
      })
    )

    it.effect("undo restores every item a list touched, the removed ones too", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const checkpoints = yield* CheckpointRepository
          const before = (yield* turn(add("milk", 1, "l"), add("eggs", 10, "piece"), staple("salt"))).items
          assert.deepStrictEqual(listed(before), [
            ["Eggs", "10 piece"],
            ["Milk", "1000 ml"],
            ["Salt", "onHand"]
          ])
          const made = yield* turn(
            on(named(before, "Milk"), { _tag: "Use", used: { _tag: "Part", amount: { quantity: 500, unit: "ml" } } }),
            useUp(named(before, "Eggs")),
            useUp(named(before, "Salt")),
            add("flour", 1, "kg")
          )
          assert.deepStrictEqual(kinds(made.changed), ["Changed", "Removed", "Changed", "Added"])
          assert.deepStrictEqual(listed(made.items), [
            ["Flour", "1000 g"],
            ["Milk", "500 ml"],
            ["Salt", "out"]
          ])
          yield* checkpoints.undo(made.id)
          assert.deepStrictEqual(listed(yield* current), listed(before))
        })
      )
    )

    it.effect("undo answers UndoConflict when an item changed since, and changes nothing", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const checkpoints = yield* CheckpointRepository
          const made = yield* turn(add("rice", 1, "kg"), add("oats", 500, "g"))
          yield* turn(useUp(named(made.items, "Rice")))
          const error = yield* Effect.flip(checkpoints.undo(made.id))
          assert.strictEqual(error._tag, "UndoConflict")
          assert.deepStrictEqual(listed(yield* current), [["Oats", "500 g"]])
        })
      )
    )

    it.effect("one refused change leaves everything as it was, and records nothing", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const sql = yield* SqlClient.SqlClient
          const checkpoints = yield* CheckpointRepository
          const pantry = yield* PantryRepository
          const { items } = yield* turn(add("milk", 1, "l"))
          const id = yield* checkpoints.open
          const error = yield* pantry
            .apply([add("flour", 1, "kg"), useUp(named(items, "Milk")), add("jackfruit", 1, "cup")])
            .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.some(id), origin: "chef" }), Effect.flip)
          assert.strictEqual(error._tag, "PantryUnitNotConvertible")
          assert.deepStrictEqual(listed(yield* current), [["Milk", "1000 ml"]])
          assert.strictEqual((yield* sql`SELECT 1 FROM checkpoint_entries WHERE checkpoint_id = ${id}`).length, 0)
        })
      )
    )

    it.effect("another Household can neither read nor change an item, by id either", () =>
      Effect.gen(function* () {
        yield* clear
        const { items } = yield* as(home, turn(add("honey", 300, "g")))
        const honey = named(items, "Honey")
        yield* as(
          neighbour,
          Effect.gen(function* () {
            const pantry = yield* PantryRepository
            assert.deepStrictEqual(yield* pantry.list, [])
            assert.strictEqual((yield* Effect.flip(pantry.get(honey.id)))._tag, "NotFound")
            const error = yield* Effect.flip(inApp(pantry.apply([on(honey, { _tag: "Remove" })])))
            assert.strictEqual(error._tag, "PantryItemNotFound")
          })
        )
        const kept = yield* as(
          home,
          Effect.flatMap(PantryRepository, (pantry) => pantry.get(honey.id))
        )
        assert.deepStrictEqual(kept, honey)
      })
    )

    it.effect("two Adds of one new food at once leave one item with the sum", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const pantry = yield* PantryRepository
          for (let round = 0; round < 5; round += 1) {
            const name = `Food ${String(round)}`
            yield* Effect.all([inApp(pantry.apply([add(name, 1, "kg")])), inApp(pantry.apply([add(name, 1, "kg")]))], {
              concurrency: 2
            })
            assert.deepStrictEqual(listed((yield* pantry.list).filter((item) => item.name === name)), [
              [name, "2000 g"]
            ])
          }
        })
      )
    )

    it.effect("purges the name of a removed item once no checkpoint can bring it back", () =>
      Effect.gen(function* () {
        yield* clear
        const sql = yield* SqlClient.SqlClient
        yield* as(
          home,
          Effect.gen(function* () {
            const { items } = yield* turn(add("figs", 3, "piece"))
            yield* turn(useUp(named(items, "Figs")))
          })
        )
        yield* sql`UPDATE pantry_items SET deleted_at = now() - interval '8 days'`
        assert.strictEqual((yield* purgeExpired).pantryItemsPurged, 0)
        yield* sql`UPDATE agent_checkpoints SET closed_at = now() - interval '8 days' WHERE state <> 'Open'`
        assert.strictEqual((yield* purgeExpired).pantryItemsPurged, 1)
        assert.deepStrictEqual(yield* sql`SELECT name FROM pantry_items`, [{ name: null }])
      })
    )

    it.effect("refuses a stored stock that is neither an amount nor a level", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const insert = (quantity: number | null, unit: string | null, level: string | null) =>
          sql`
            INSERT INTO pantry_items (id, household_id, name, place, quantity, unit, level)
            VALUES (gen_random_uuid(), ${home.householdId}, 'x', 'pantry', ${quantity}, ${unit}, ${level})
          `.pipe(Effect.result, Effect.map(Result.isSuccess))
        assert.deepStrictEqual(
          yield* Effect.all([
            insert(1, "g", null),
            insert(null, null, "low"),
            insert(1, null, null),
            insert(null, "g", null),
            insert(1, "g", "low"),
            insert(0, "g", null),
            insert(1, "kg", null),
            insert(null, null, null)
          ]),
          [true, true, false, false, false, false, false, false]
        )
      })
    )
  })
})
