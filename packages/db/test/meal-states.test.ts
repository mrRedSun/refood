import { assert, describe, layer } from "@effect/vitest"
import {
  HouseholdId,
  MemberId,
  MondayDate,
  MealStateInput,
  type MealSlot,
  PantryChange,
  type PantryItem,
  PositiveQuantity,
  Servings,
  RecipeContent,
  type ReservationInput
} from "@refood/domain"
import { Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  ChangeContext,
  CheckpointRepository,
  CheckpointRepositoryLive,
  HouseholdScope,
  PantryRepository,
  PantryRepositoryLive,
  PlanRepository,
  PlanRepositoryLive,
  purgeExpired,
  RecipeRepository,
  RecipeRepositoryLive,
  type SlotProgress
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2e01"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2e11")
}
const neighbour = {
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2e02"),
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2e12")
}

const as = <A, E, R>(who: typeof home, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(PantryRepositoryLive, PlanRepositoryLive, RecipeRepositoryLive, CheckpointRepositoryLive).pipe(
        Layer.provideMerge(Layer.succeed(HouseholdScope, who))
      )
    )
  )

/** Runs `effect` as a change of the chef's, outside any checkpoint. */
const byChef = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "chef" })

/** Runs `effect` as one turn and returns its checkpoint with the result. */
const turn = <A, E, R>(effect: Effect.Effect<A, E, R>, origin: "chef" | "outside" = "chef") =>
  Effect.gen(function* () {
    const checkpoints = yield* CheckpointRepository
    const id = yield* checkpoints.open
    const result = yield* Effect.provideService(effect, ChangeContext, { checkpoint: Option.some(id), origin })
    yield* checkpoints.close(id, Option.none())
    return { id, result }
  })

const pasta = Schema.decodeUnknownSync(RecipeContent)({
  title: "Pasta",
  locale: "en",
  servings: 2,
  ingredients: [
    { name: "spaghetti", amount: { quantity: 200, unit: "g" }, confidence: null, grams: null, nutrition: null }
  ],
  steps: []
})

const decodeChange = Schema.decodeUnknownSync(PantryChange)
const decodeState = Schema.decodeUnknownSync(MealStateInput)
const prepped = (ingredient = 0) =>
  decodeState({ _tag: "Prepped", steps: [{ text: "Boil it", timerSeconds: null, uses: [{ ingredient }] }] })
const cooked = decodeState({ _tag: "Cooked", reheat: "Warm in a pan" })
const uncooked = decodeState({ _tag: "Uncooked" })

const grams = (item: PantryItem, quantity: number): ReservationInput => ({
  pantryItemId: item.id,
  amount: { quantity: PositiveQuantity.make(quantity), unit: "g" }
})

const put = (name: string, quantity: number, homeMade?: Record<string, unknown>) =>
  Effect.gen(function* () {
    const pantry = yield* PantryRepository
    const { changed } = yield* byChef(
      pantry.apply([
        decodeChange({
          _tag: "Add",
          name,
          stock: { _tag: "Measured", amount: { quantity, unit: "g" } },
          ...(homeMade === undefined ? {} : { homeMade })
        })
      ])
    )
    const [change] = changed
    assert.strictEqual(change?._tag, "Added")
    return Option.getOrThrow(Option.fromNullishOr(change?._tag === "Added" ? change.after : undefined))
  })

const stocks = Effect.gen(function* () {
  const pantry = yield* PantryRepository
  return (yield* pantry.list).map((item) => [
    item.name,
    item.stock._tag === "Measured" ? item.stock.amount.quantity : item.stock.level
  ])
})

const monday = Schema.decodeUnknownSync(MondayDate)("2026-12-28")

const clear = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`DELETE FROM meal_slots`
  yield* sql`DELETE FROM weekly_plans`
  yield* sql`DELETE FROM pantry_items`
})

/** A dish of a new week's plan, for the Household in context. */
const dish = (day: number) =>
  Effect.gen(function* () {
    const recipes = yield* RecipeRepository
    const plans = yield* PlanRepository
    const recipe = yield* byChef(recipes.create(pasta))
    const found = yield* plans.forWeek(monday)
    const plan = Option.isSome(found) ? found.value.plan : yield* Effect.orDie(byChef(plans.create(monday)))
    const slot = yield* byChef(
      plans.addSlot(plan.id, { day, meal: "dinner", recipeId: Option.some(recipe.id), servings: Servings.make(2) })
    )
    return { plan, recipe, slot }
  })

const progress = (slot: MealSlot, change: SlotProgress) =>
  Effect.gen(function* () {
    const plans = yield* PlanRepository
    return yield* byChef(plans.setProgress(slot.id, slot.version, change))
  })

const slotNow = (slot: MealSlot) =>
  Effect.gen(function* () {
    const plans = yield* PlanRepository
    const found = yield* plans.forWeek(monday)
    const slots = Option.getOrThrow(found).slots
    return Option.getOrThrow(Option.fromNullishOr(slots.find((other) => other.id === slot.id)))
  })

const held = Effect.gen(function* () {
  const plans = yield* PlanRepository
  return (yield* plans.holds).map((hold) => [hold.slotId, hold.amount.quantity])
})

describe.skipIf(!hasTestDatabase)("meal states", () => {
  layer(TestDatabase)((it) => {
    it.effect("set up two Households", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        for (const who of [home, neighbour]) {
          yield* sql`INSERT INTO households (id, name) VALUES (${who.householdId}, 'Household')`
          yield* sql`
            INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
            VALUES (${who.memberId}, ${who.householdId}, ${`subject-${who.memberId}`}, 'Member', 'en')
          `
        }
      })
    )

    it.effect("a slot goes from uncooked to prepped, cooked and back, and undo puts it back", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const plans = yield* PlanRepository
          const checkpoints = yield* CheckpointRepository
          const { recipe, slot } = yield* dish(0)
          assert.deepStrictEqual([slot.state._tag, slot.eaten, slot.reserved], ["Uncooked", false, []])

          const first = yield* progress(slot, { state: prepped() })
          assert.deepStrictEqual(first.state._tag === "Prepped" ? [first.state.revisionId, first.state.origin] : null, [
            recipe.revisionId,
            "chef"
          ])
          const second = yield* turn(plans.setProgress(first.id, first.version, { state: cooked }), "outside")
          assert.deepStrictEqual(second.result.state, {
            _tag: "Cooked",
            reheat: Option.some("Warm in a pan"),
            origin: "outside"
          })
          yield* checkpoints.undo(second.id)
          const back = yield* slotNow(slot)
          assert.deepStrictEqual(back.state, first.state)
          assert.strictEqual((yield* progress(back, { state: uncooked })).state._tag, "Uncooked")
        })
      )
    )

    it.effect("finishing steps need a Recipe, and name only its ingredients", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const plans = yield* PlanRepository
          const { plan, slot } = yield* dish(0)
          const beyond = yield* Effect.flip(progress(slot, { state: prepped(1) }))
          assert.strictEqual(beyond._tag, "UnknownIngredient")
          const empty = yield* byChef(
            plans.addSlot(plan.id, { day: 1, meal: "dinner", recipeId: Option.none(), servings: Servings.make(2) })
          )
          assert.strictEqual((yield* Effect.flip(progress(empty, { state: prepped() })))._tag, "NotFound")
        })
      )
    )

    it.effect("eating takes the reserved food, and not having eaten it puts it back", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const rice = yield* put("rice", 800)
          const { slot } = yield* dish(0)
          const holding = yield* progress(slot, { reserved: [grams(rice, 500)] })
          assert.deepStrictEqual(yield* held, [[slot.id, 500]])
          assert.deepStrictEqual(
            (yield* (yield* PlanRepository).holds).map(({ date }) => date),
            [monday]
          )
          assert.deepStrictEqual(yield* stocks, [["Rice", 800]])

          const eaten = yield* progress(holding, { eaten: true })
          assert.isTrue(eaten.eaten)
          assert.deepStrictEqual(yield* stocks, [["Rice", 300]])
          assert.deepStrictEqual(yield* held, [])

          const again = yield* progress(eaten, { eaten: true })
          assert.deepStrictEqual(yield* stocks, [["Rice", 300]])

          yield* progress(again, { eaten: false })
          assert.deepStrictEqual(yield* stocks, [["Rice", 800]])
          assert.deepStrictEqual(yield* held, [[slot.id, 500]])
        })
      )
    )

    it.effect("an item eaten whole comes back as it was, and undo restores both", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const plans = yield* PlanRepository
          const pantry = yield* PantryRepository
          const checkpoints = yield* CheckpointRepository
          const sauce = yield* put("sauce", 300, { madeOn: "2026-12-20", howToUse: "Thaw first" })
          const { slot } = yield* dish(0)
          const holding = yield* progress(slot, { reserved: [grams(sauce, 300)] })

          const meal = yield* turn(plans.setProgress(holding.id, holding.version, { eaten: true }))
          assert.deepStrictEqual(yield* stocks, [])
          yield* checkpoints.undo(meal.id)
          assert.deepStrictEqual(yield* stocks, [["Sauce", 300]])
          assert.isFalse((yield* slotNow(slot)).eaten)

          const eaten = yield* progress(yield* slotNow(slot), { eaten: true })
          const back = yield* turn(plans.setProgress(eaten.id, eaten.version, { eaten: false }))
          const [item] = yield* pantry.list
          assert.strictEqual(item?.id, sauce.id)
          assert.deepStrictEqual(item?.homeMade, sauce.homeMade)
          yield* checkpoints.undo(back.id)
          assert.deepStrictEqual(yield* stocks, [])
          assert.isTrue((yield* slotNow(slot)).eaten)
        })
      )
    )

    it.effect("refuses more than is left, and what another meal holds", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const rice = yield* put("rice", 500)
          const tuesday = (yield* dish(1)).slot
          const friday = (yield* dish(4)).slot
          const tooMuch = yield* Effect.flip(progress(tuesday, { reserved: [grams(rice, 600)] }))
          assert.strictEqual(tooMuch._tag, "PantryAmountNotFree")
          assert.strictEqual((yield* slotNow(tuesday)).version, tuesday.version)

          const holding = yield* progress(tuesday, { reserved: [grams(rice, 400)] })
          const second = yield* Effect.flip(progress(friday, { reserved: [grams(rice, 200)] }))
          assert.deepStrictEqual(
            second._tag === "PantryAmountNotFree" ? Option.map(second.free, (free) => free.quantity) : null,
            Option.some(100)
          )
          // A meal may restate what it holds itself.
          yield* progress(holding, { reserved: [grams(rice, 500)] })
        })
      )
    )

    it.effect("takes only what is there when somebody used some of the reserved food", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const pantry = yield* PantryRepository
          const rice = yield* put("rice", 500)
          const { slot } = yield* dish(0)
          const holding = yield* progress(slot, { reserved: [grams(rice, 500)] })
          yield* byChef(
            pantry.apply([
              decodeChange({
                _tag: "Use",
                itemId: rice.id,
                version: rice.version,
                used: { _tag: "Part", amount: { quantity: 300, unit: "g" } }
              })
            ])
          )
          const eaten = yield* progress(holding, { eaten: true })
          assert.deepStrictEqual(
            eaten.reserved.map((reservation) => reservation.amount.quantity),
            [200]
          )
          yield* progress(eaten, { eaten: false })
          assert.deepStrictEqual(yield* stocks, [["Rice", 200]])
        })
      )
    )

    it.effect("releases what a slot holds when its Recipe changes or it is cleared", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const plans = yield* PlanRepository
          const recipes = yield* RecipeRepository
          const rice = yield* put("rice", 500)
          const { recipe, slot } = yield* dish(0)
          const holding = yield* progress(slot, { state: cooked, reserved: [grams(rice, 500)] })
          const input = { day: 0, meal: "dinner" as const, servings: Servings.make(2) }

          const same = yield* byChef(
            plans.updateSlot(holding.id, holding.version, { ...input, recipeId: Option.some(recipe.id) })
          )
          assert.deepStrictEqual([same.state, same.reserved], [holding.state, holding.reserved])

          const other = yield* byChef(recipes.create(pasta))
          const changed = yield* byChef(
            plans.updateSlot(same.id, same.version, { ...input, recipeId: Option.some(other.id) })
          )
          assert.deepStrictEqual([changed.state._tag, changed.eaten, changed.reserved], ["Uncooked", false, []])
          assert.deepStrictEqual(yield* held, [])

          const again = yield* progress(changed, { reserved: [grams(rice, 500)] })
          yield* byChef(plans.removeSlot(again.id, again.version))
          assert.deepStrictEqual(yield* held, [])
          assert.deepStrictEqual(yield* stocks, [["Rice", 500]])
        })
      )
    )

    it.effect("keeps each Household's slots, food and Recipes to itself", () =>
      Effect.gen(function* () {
        yield* clear
        const mine = yield* as(
          home,
          Effect.gen(function* () {
            const rice = yield* put("rice", 500)
            const { slot, recipe } = yield* dish(0)
            yield* progress(slot, { reserved: [grams(rice, 100)] })
            return { rice, slot: yield* slotNow(slot), recipe }
          })
        )
        yield* as(
          neighbour,
          Effect.gen(function* () {
            const plans = yield* PlanRepository
            const pantry = yield* PantryRepository
            assert.deepStrictEqual(yield* held, [])
            const theirs = yield* Effect.flip(progress(mine.slot, { eaten: true }))
            assert.strictEqual(theirs._tag, "NotFound")
            const { slot } = yield* dish(0)
            const reached = yield* Effect.flip(progress(slot, { reserved: [grams(mine.rice, 100)] }))
            assert.strictEqual(reached._tag, "PantryItemNotFound")
            const linked = yield* Effect.flip(
              byChef(
                pantry.apply([
                  decodeChange({
                    _tag: "Add",
                    name: "soup",
                    stock: { _tag: "Staple", level: "onHand" },
                    homeMade: { recipeId: mine.recipe.id }
                  })
                ])
              )
            )
            assert.strictEqual(linked._tag, "PantryRecipeNotFound")
            assert.deepStrictEqual(yield* plans.holds, [])
          })
        )
        yield* as(
          home,
          Effect.gen(function* () {
            assert.deepStrictEqual(yield* stocks, [["Rice", 500]])
          })
        )
      })
    )

    it.effect("keeps food made at home when its Recipe is deleted", () =>
      as(
        home,
        Effect.gen(function* () {
          yield* clear
          const recipes = yield* RecipeRepository
          const pantry = yield* PantryRepository
          const recipe = yield* byChef(recipes.create(pasta))
          const sauce = yield* put("sauce", 300, { recipeId: recipe.id, bestBefore: "2027-03-01" })
          yield* byChef(recipes.remove(recipe.id, recipe.version))
          const [item] = yield* pantry.list
          assert.deepStrictEqual(item, sauce)
          // Changing it does not ask for the deleted Recipe again.
          yield* byChef(
            pantry.apply([
              decodeChange({ _tag: "Set", itemId: sauce.id, version: 0, homeMade: { howToUse: "Thaw first" } })
            ])
          )
        })
      )
    )

    it.effect("purges the words of removed slots and food once they can no longer be undone", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* clear
        yield* as(
          home,
          Effect.gen(function* () {
            const plans = yield* PlanRepository
            const pantry = yield* PantryRepository
            const sauce = yield* put("sauce", 300, { howToUse: "Thaw first" })
            const { slot } = yield* dish(0)
            const done = yield* progress(slot, { state: cooked })
            yield* byChef(plans.removeSlot(done.id, done.version))
            yield* byChef(pantry.apply([decodeChange({ _tag: "Remove", itemId: sauce.id, version: 0 })]))
          })
        )
        yield* sql`UPDATE meal_slots SET deleted_at = now() - interval '8 days'`
        yield* sql`UPDATE pantry_items SET deleted_at = now() - interval '8 days'`
        yield* sql`UPDATE agent_checkpoints SET closed_at = now() - interval '8 days' WHERE state <> 'Open'`
        yield* purgeExpired
        assert.deepStrictEqual(yield* sql`SELECT state FROM meal_slots`, [{ state: null }])
        assert.deepStrictEqual(yield* sql`SELECT name, home_made FROM pantry_items`, [{ name: null, home_made: null }])
      })
    )
  })
})
