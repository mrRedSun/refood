import { assert, describe, layer } from "@effect/vitest"
import { AgentCheckpointId, MealSlot, type MealSlotId, type MemberId, WeekView } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { createRecipe, E2e, inHousehold, joining, person } from "./support/World.ts"

const week = "2027-01-11"

const Written = Schema.Struct({ checkpointId: AgentCheckpointId, slots: Schema.Array(MealSlot) })

const put = (browser: Browser, write: object) =>
  Effect.flatMap(browser.request("PUT", `/api/plans/${week}/slots`, { json: write }), (page) => {
    assert.strictEqual(page.status, 200, page.text)
    return json(Written, page)
  })

const weekOf = (browser: Browser) =>
  Effect.flatMap(browser.request("GET", `/api/plans/${week}`), (page) => json(WeekView, page))

const slotIn = (view: WeekView, id: MealSlotId) => view.slots.find(({ slot }) => slot.id === id)

describe.skipIf(!hasTestDatabase)("dishes for some Members only, end to end", () => {
  layer(E2e.layer, { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("gives a Member a dish instead of the shared one, counts each their own, and undoes it", () =>
      Effect.gen(function* () {
        const { browser: olena } = yield* inHousehold(person("Olena"), "Kovals")
        const taras = yield* joining(olena, person("Taras"))
        const salad = yield* createRecipe(olena, "Beet salad")
        const eggs = yield* createRecipe(olena, "Fried eggs")
        const people = (yield* weekOf(olena)).people
        const idOf = (name: string): MemberId => {
          const found = people.find((member) => member.displayName === name)
          assert.isDefined(found)
          return found.memberId
        }

        const [shared] = (yield* put(olena, {
          _tag: "Add",
          day: 1,
          meal: "breakfast",
          recipeId: salad.id,
          servings: 2
        })).slots
        assert.deepStrictEqual(shared?.eatenBy, { _tag: "Everyone" })
        const before = yield* weekOf(olena)

        const given = yield* put(olena, {
          _tag: "Add",
          day: 1,
          meal: "breakfast",
          recipeId: eggs.id,
          servings: 1,
          eatenBy: { _tag: "Members", memberIds: [idOf("Taras")] }
        })
        const [own] = given.slots
        assert.isDefined(own)
        assert.isDefined(shared)
        const after = yield* weekOf(olena)
        // The shared dish is Olena's alone now, and cooked for one.
        assert.deepStrictEqual(
          [slotIn(after, shared.id)?.slot.eatenBy, slotIn(after, shared.id)?.slot.servings],
          [{ _tag: "Members", memberIds: [idOf("Olena")] }, 1]
        )
        // Each person's day has their own dish: the reader's figures, and Taras's among the people.
        assert.deepStrictEqual(after.days[1], slotIn(after, shared.id)?.macros.pipe(Option.getOrUndefined))
        assert.deepStrictEqual(
          after.people.find((member) => member.memberId === idOf("Taras"))?.days[1],
          slotIn(after, own.id)?.macros.pipe(Option.getOrUndefined)
        )
        assert.deepStrictEqual(
          (yield* weekOf(taras)).days[1],
          slotIn(after, own.id)?.macros.pipe(Option.getOrUndefined)
        )

        const undone = yield* olena.request("POST", `/api/checkpoints/${given.checkpointId}/undo`)
        assert.strictEqual(undone.status, 200, undone.text)
        const back = yield* weekOf(olena)
        assert.deepStrictEqual(
          back.slots.map(({ slot }) => [slot.id, slot.servings, slot.eatenBy]),
          before.slots.map(({ slot }) => [slot.id, slot.servings, slot.eatenBy])
        )
        assert.deepStrictEqual(back.days, before.days)
      })
    )

    it.effect("keeps the shared dish for everyone when the new one comes alongside it", () =>
      Effect.gen(function* () {
        const { browser: olena } = yield* inHousehold(person("Olena"), "Kovals")
        yield* joining(olena, person("Taras"))
        const salad = yield* createRecipe(olena, "Beet salad")
        const me = (yield* weekOf(olena)).people.find((member) => member.displayName === "Olena")?.memberId
        yield* put(olena, { _tag: "Add", day: 2, meal: "lunch", recipeId: salad.id, servings: 2 })
        yield* put(olena, {
          _tag: "Add",
          day: 2,
          meal: "lunch",
          recipeId: salad.id,
          servings: 1,
          eatenBy: { _tag: "Members", memberIds: [me] },
          shared: "alongside"
        })
        assert.deepStrictEqual((yield* weekOf(olena)).slots.map(({ slot }) => slot.eatenBy._tag).toSorted(), [
          "Everyone",
          "Members"
        ])
      })
    )

    it.effect("refuses a dish for somebody outside the Household", () =>
      Effect.gen(function* () {
        const { browser: olena } = yield* inHousehold(person("Olena"), "Kovals")
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        const outsider = (yield* weekOf(stranger)).people[0]?.memberId
        const refused = yield* olena.request("PUT", `/api/plans/${week}/slots`, {
          json: {
            _tag: "Add",
            day: 3,
            meal: "dinner",
            recipeId: null,
            servings: 1,
            eatenBy: { _tag: "Members", memberIds: [outsider] }
          }
        })
        assert.strictEqual(refused.status, 404, refused.text)
        assert.include(refused.text, "EaterNotFound")
        assert.deepStrictEqual((yield* weekOf(olena)).slots, [])
      })
    )
  })
})
