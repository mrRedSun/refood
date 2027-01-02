import { assert, describe, it } from "@effect/vitest"
import { addDays, IsoDate, todayAt } from "@refood/domain"
import { DateTime, Duration, Effect } from "effect"
import { callsTools, says, scriptedModel } from "./fakes.ts"
import {
  evaluateMealPreps,
  fridgeLimit,
  judgeMealPrep,
  type PrepCase,
  prepCases,
  prepKitchen
} from "./support/mealPrepEvaluation.ts"

const today = IsoDate.make("2027-01-02")

interface Keeps {
  readonly place: "fridge" | "freezer"
  readonly days: number
}

/** The soup case written through the real tool: the first meals from the fridge, the last from the freezer. */
const soup = (fresh: number, place: Keeps["place"] = "freezer", name = "Lentil soup") =>
  Effect.gen(function* () {
    const kitchen = prepKitchen(prepCases.soupForFiveDays, today)
    const slots = kitchen.slots
    const food = (slotIds: readonly string[], keeps: Keeps) => ({
      name,
      unit: "piece",
      meals: slotIds.map((slotId) => ({ slotId, quantity: 4 })),
      keeps: [keeps]
    })
    const result = yield* kitchen.call("create_meal_prep", {
      cookOn: addDays(today, 1),
      title: "Soup",
      equipment: [],
      storingMinutes: 10,
      dishes: [
        {
          name: "Lentil soup",
          foods: [
            food(slots.slice(0, fresh), { place: "fridge", days: 6 }),
            ...(fresh < slots.length ? [food(slots.slice(fresh), { place, days: 30 })] : [])
          ]
        }
      ],
      steps: [{ title: "Cook", actions: [{ text: "Cook the soup." }], minutes: 20, dishes: [0] }]
    })
    assert.isFalse(result.isError, JSON.stringify(result.content))
    return kitchen
  })

const problems = (kind: PrepCase, kitchen: ReturnType<typeof prepKitchen>, reply = "") =>
  judgeMealPrep({ kind, outcome: "done", preps: kitchen.preps(), written: kitchen.written, reply, today })

describe("the judge of MealPreps", () => {
  it("knows plants by name, and takes the rest for meat or soup", () => {
    assert.deepStrictEqual(
      ["Cooked rice", "Breaded cutlets, raw", "Lentil soup", "Beef with rice"].map(fridgeLimit),
      [4, 1, 3, 3]
    )
  })

  it.effect("accepts a soup whose later portions are frozen", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(problems("soupForFiveDays", yield* soup(3)), [])
    })
  )

  it.effect("finds food kept in the fridge too long, whatever the chef claims", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(problems("soupForFiveDays", yield* soup(5)), [
        '"Lentil soup" is eaten after 4 days in the fridge',
        '"Lentil soup" is eaten after 5 days in the fridge'
      ])
    })
  )

  it.effect("misses nothing each case asks for", () =>
    Effect.gen(function* () {
      const kitchen = yield* soup(3)
      assert.deepStrictEqual(problems("oneHour", kitchen), [])
      assert.deepStrictEqual(problems("breadedCutlet", kitchen), ["the cutlets are fried ahead"])
      assert.lengthOf(problems("oneMeat", kitchen), 1)
      assert.lengthOf(problems("freezerBatch", kitchen), 1)
      assert.deepStrictEqual(problems("oneHour", prepKitchen(prepCases.oneHour, today)), ["0 MealPreps written"])
    })
  )

  it.effect("wants a changed plan discussed, and nothing written", () =>
    Effect.gen(function* () {
      const untouched = prepKitchen(prepCases.planChanged, today)
      assert.deepStrictEqual(problems("planChanged", untouched, "Freeze two portions, or eat it for lunch?"), [])
      assert.lengthOf(problems("planChanged", untouched, "Enjoy your evening."), 1)
      assert.include(problems("planChanged", yield* soup(3), "I froze it.").join(), "create_meal_prep")
    })
  )

  it.live("asks the six requests of a chef who knows the kitchen and can use its tools", () =>
    Effect.gen(function* () {
      const model = scriptedModel(
        callsTools(["find_meal_preps", { status: "active", query: null }], ["get_pantry", {}]),
        says("Freeze it instead.")
      )
      const lines: string[] = []
      const judged = yield* evaluateMealPreps(model.layer, {
        runs: 1,
        concurrency: 1,
        patience: Duration.seconds(5),
        today: todayAt(yield* DateTime.now),
        print: (line) => lines.push(line)
      })

      assert.deepStrictEqual(
        judged.flatMap(({ kind, problems }) => (problems.length === 0 ? [kind] : [])),
        ["planChanged"]
      )
      assert.lengthOf(judged, 6)
      assert.include(model.asked[0]?.prompt, "four hob rings")
      assert.include(model.asked.at(-1)?.prompt, "Red lentil soup")
      assert.include(lines.join("\n"), "tools: find_meal_preps:succeeded, get_pantry:succeeded")
    })
  )
})
