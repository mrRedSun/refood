import { assert, describe, it } from "@effect/vitest"
import type { PrepWithMeals } from "@refood/db"
import { AggregateVersion, IsoDate, MealPrepId, MealPrepRevisionId, noProgress, writeMealPrep } from "@refood/domain"
import { Effect, Layer, Option, Result, Schema } from "effect"
import { randomUUID } from "node:crypto"
import { HouseholdData, McpTools, type Repositories } from "../src/index.ts"
import { fakeServices, home, makeWorld } from "./support/Fakes.ts"

const WarningsAnswer = Schema.Struct({
  id: MealPrepId,
  warnings: Schema.Array(Schema.Struct({ warning: Schema.String }))
})

const prepLayer = () => {
  const world = makeWorld()
  const preps = new Map<MealPrepId, PrepWithMeals>()
  const base = fakeServices(world)
  const wrapped = Layer.effect(
    HouseholdData,
    Effect.map(HouseholdData, (data) =>
      HouseholdData.of({
        forScope: (scope) =>
          Effect.map(data.forScope(scope), (repos): Repositories => ({
            ...repos,
            preps: {
              ...repos.preps,
              create: (input, cookOn) =>
                Effect.sync(() => {
                  const written = Result.getOrThrow(
                    writeMealPrep(input, {
                      cookOn,
                      meals: new Map(),
                      recipes: new Map(),
                      elsewhere: new Map()
                    })
                  )
                  const id = MealPrepId.make(randomUUID())
                  const row: PrepWithMeals = {
                    prep: {
                      id,
                      householdId: scope.householdId,
                      cookOn,
                      revisionId: MealPrepRevisionId.make(randomUUID()),
                      ...written,
                      origin: "chef",
                      progress: noProgress,
                      archivedAt: Option.none(),
                      version: AggregateVersion.make(0)
                    },
                    meals: new Map()
                  }
                  preps.set(id, row)
                  return row
                }),
              get: (id) => {
                const found = preps.get(id)
                return found === undefined ? Effect.die("unexpected prep id") : Effect.succeed(found)
              }
            }
          }))
      })
    )
  ).pipe(Layer.provide(base))
  return McpTools.layer.pipe(Layer.provide(Layer.merge(base, wrapped)))
}

describe("meal prep tool warnings", () => {
  it.effect("warns on mixed units, missing fromStep amounts, and excess fromStep amounts", () =>
    Effect.gen(function* () {
      const tools = yield* McpTools
      const created = yield* tools.call(home, ["plan:write", "plan:read"], "create_meal_prep", {
        cookOn: IsoDate.make("2027-01-03"),
        title: "Sunday prep",
        equipment: [{ name: "Pot", count: 1 }],
        storingMinutes: 10,
        dishes: [
          {
            name: "Lentil soup",
            foods: [{ name: "Lentil soup", unit: "g", meals: [], extra: 800, keeps: [{ place: "fridge", days: 3 }] }]
          },
          {
            name: "Chicken chili",
            foods: [{ name: "Chicken chili", unit: "g", meals: [], extra: 800, keeps: [{ place: "fridge", days: 3 }] }]
          }
        ],
        steps: [
          {
            title: "Prepare vegetables",
            actions: [{ text: "Chop the onion and carrot." }],
            minutes: 10,
            dishes: [0, 1],
            uses: [
              {
                food: "Onion",
                dishes: [
                  { dish: 0, amount: { quantity: 60, unit: "g" } },
                  { dish: 1, amount: { quantity: 0.5, unit: "piece" } }
                ]
              },
              {
                food: "Carrot",
                dishes: [
                  { dish: 0, amount: { quantity: 80, unit: "g" } },
                  { dish: 1, amount: { quantity: 80, unit: "g" } }
                ]
              }
            ]
          },
          {
            title: "Start the soup",
            actions: [{ text: "Sweat the onion and carrot." }],
            minutes: 5,
            dishes: [0],
            uses: [
              { food: "Onion", fromStep: 0, dishes: [{ dish: 0 }] },
              { food: "Carrot", fromStep: 0, dishes: [{ dish: 0, amount: { quantity: 100, unit: "g" } }] }
            ]
          },
          {
            title: "Start the chili",
            actions: [{ text: "Brown the carrot." }],
            minutes: 5,
            dishes: [1],
            uses: [{ food: "Carrot", fromStep: 0, dishes: [{ dish: 1, amount: { quantity: 100, unit: "g" } }] }]
          }
        ]
      })

      assert.isFalse(created.isError, JSON.stringify(created.content))
      const decoded = Schema.decodeUnknownSync(WarningsAnswer)(created.content)
      const messages = decoded.warnings.map(({ warning }) => warning)
      assert.isTrue(messages.some((text) => text.includes("mixed units")))
      assert.isTrue(messages.some((text) => text.includes("missing a per-dish amount")))
      assert.isTrue(messages.some((text) => text.includes("exceed what the earlier step made")))

      const read = yield* tools.call(home, ["plan:read"], "read_meal_prep", { id: decoded.id })
      assert.isFalse(read.isError, JSON.stringify(read.content))
      const readWarnings = Schema.decodeUnknownSync(
        Schema.Struct({ warnings: Schema.Array(Schema.Struct({ warning: Schema.String })) })
      )(read.content)
      assert.strictEqual(readWarnings.warnings.length, decoded.warnings.length)
    }).pipe(Effect.provide(prepLayer()))
  )
})
