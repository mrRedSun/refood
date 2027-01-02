import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import {
  excessFromStepAmounts,
  findPrepUse,
  missingFromStepAmounts,
  mixedFoodUnits,
  PrepStep,
  samePrepFood,
  strayDoneWhen
} from "../src/index.ts"

const step = Schema.decodeUnknownSync(PrepStep)

const bolognese = (doneWhen: string, actions: readonly string[]) => [
  step({
    title: "Fry the mince",
    actions: [{ text: "Fry the mince with the onion and carrot in the big pan." }],
    minutes: 10,
    dishes: [0],
    uses: [
      { food: "mince", dishes: [{ dish: 0 }] },
      { food: "onion", dishes: [{ dish: 0 }] },
      { food: "carrot", dishes: [{ dish: 0 }] }
    ]
  }),
  step({
    title: "Add the tomatoes",
    actions: actions.map((text) => ({ text })),
    minutes: 5,
    dishes: [0],
    uses: [
      { food: "tomatoes", dishes: [{ dish: 0 }] },
      { food: "water", dishes: [{ dish: 0 }] }
    ],
    doneWhen
  })
]

describe("the words of a meal prep's steps", () => {
  it("catches a sign of being done that speaks of food its step leaves unnamed", () => {
    const steps = bolognese("The carrot is soft.", ["Add the tomatoes and water."])
    assert.deepStrictEqual(strayDoneWhen({ steps }), [{ step: 1, foods: ["carrot"] }])
  })

  it("lets a step that names the pot and what is in it speak of that food", () => {
    const steps = bolognese("The carrot is soft.", [
      "Into the big pan with the mince, onion and carrot, add the tomatoes and water."
    ])
    assert.deepStrictEqual(strayDoneWhen({ steps }), [])
    assert.deepStrictEqual(strayDoneWhen({ steps: bolognese("The sauce has thickened.", ["Add the tomatoes."]) }), [])
  })

  it("finds a Ukrainian food in another case", () => {
    const steps = [
      step({
        title: "Обсмажити",
        actions: [{ text: "Обсмажити фарш із морквою." }],
        minutes: 10,
        dishes: [0],
        uses: [{ food: "морква", dishes: [{ dish: 0 }] }]
      }),
      step({
        title: "Додати томати",
        actions: [{ text: "Додати томати." }],
        minutes: 5,
        dishes: [0],
        uses: [{ food: "томати", dishes: [{ dish: 0 }] }],
        doneWhen: "Шматочки моркви м'які."
      })
    ]
    assert.deepStrictEqual(strayDoneWhen({ steps }), [{ step: 1, foods: ["морква"] }])
  })
})

describe("matching meal prep food names", () => {
  it("matches case, spacing, preparation suffixes and filler words conservatively", () => {
    assert.isTrue(samePrepFood("Onion", "onion"))
    assert.isTrue(samePrepFood("Onion", "Onion, finely chopped"))
    assert.isTrue(samePrepFood("Onion", "Chopped onion"))
    assert.isTrue(samePrepFood("Цибуля", "Дрібно нарізана цибуля"))
    assert.isTrue(samePrepFood("Tomatoes", "tomato"))
    assert.isFalse(samePrepFood("Onion", "Red onion"))
    assert.isFalse(samePrepFood("Onion", "Onion soup"))
    assert.isFalse(samePrepFood("Bell pepper", "Black pepper"))
    assert.isFalse(samePrepFood("pepper", "peppers"))
  })

  it("prefers exact matches over preparation-stripped ones in findPrepUse", () => {
    const prep = step({
      title: "Prep onions",
      actions: [{ text: "Chop both onions." }],
      minutes: 5,
      dishes: [0, 1],
      uses: [
        { food: "Onion, finely chopped", dishes: [{ dish: 0, amount: { quantity: 60, unit: "g" } }] },
        { food: "Onion", dishes: [{ dish: 1, amount: { quantity: 100, unit: "g" } }] }
      ]
    })
    assert.strictEqual(findPrepUse(prep, "Onion")?.food, "Onion")
    assert.strictEqual(findPrepUse(prep, "Chopped onion")?.food, "Onion, finely chopped")
  })
})

describe("meal prep unit and fromStep warnings", () => {
  it("warns when the same food uses mixed units within a step or across steps", () => {
    const sameStep = [
      step({
        title: "Prep vegetables",
        actions: [{ text: "Chop onion." }],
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
          { food: "Egg", dishes: [{ dish: 0, amount: { quantity: 2, unit: "piece" } }] }
        ]
      })
    ]
    assert.deepStrictEqual(mixedFoodUnits({ steps: sameStep }), [{ food: "Onion", units: ["g", "piece"], steps: [0] }])

    const acrossSteps = [
      step({
        title: "Prep",
        actions: [{ text: "Chop onion." }],
        minutes: 5,
        dishes: [0],
        uses: [{ food: "Onion", dishes: [{ dish: 0, amount: { quantity: 150, unit: "g" } }] }]
      }),
      step({
        title: "Cook",
        actions: [{ text: "Add onion." }],
        minutes: 5,
        dishes: [1],
        uses: [{ food: "Onion, chopped", fromStep: 0, dishes: [{ dish: 1, amount: { quantity: 1, unit: "piece" } }] }]
      })
    ]
    assert.deepStrictEqual(mixedFoodUnits({ steps: acrossSteps }), [
      { food: "Onion", units: ["g", "piece"], steps: [0, 1] }
    ])
  })

  it("warns when a fromStep use is missing a per-dish amount", () => {
    const steps = [
      step({
        title: "Chop",
        actions: [{ text: "Chop onion." }],
        minutes: 5,
        dishes: [0, 1],
        uses: [
          {
            food: "Onion",
            dishes: [
              { dish: 0, amount: { quantity: 60, unit: "g" } },
              { dish: 1, amount: { quantity: 100, unit: "g" } }
            ]
          },
          { food: "Salt", dishes: [{ dish: 0 }] }
        ]
      }),
      step({
        title: "Sweat",
        actions: [{ text: "Sweat onion." }],
        minutes: 5,
        dishes: [0, 1],
        uses: [
          {
            food: "Onion",
            fromStep: 0,
            dishes: [{ dish: 0, amount: { quantity: 60, unit: "g" } }, { dish: 1 }]
          }
        ]
      })
    ]
    assert.deepStrictEqual(missingFromStepAmounts({ steps }), [{ step: 1, food: "Onion", fromStep: 0, dishes: [1] }])
  })

  it("warns when total fromStep amounts exceed what the source step produced", () => {
    const steps = [
      step({
        title: "Chop",
        actions: [{ text: "Chop onion." }],
        minutes: 5,
        dishes: [0, 1],
        uses: [
          {
            food: "Onion",
            dishes: [
              { dish: 0, amount: { quantity: 0.1, unit: "kg" } },
              { dish: 1, amount: { quantity: 0.1, unit: "kg" } }
            ]
          }
        ]
      }),
      step({
        title: "Soup",
        actions: [{ text: "Fry onion." }],
        minutes: 5,
        dishes: [0],
        uses: [{ food: "Onion, chopped", fromStep: 0, dishes: [{ dish: 0, amount: { quantity: 120, unit: "g" } }] }]
      }),
      step({
        title: "Chili",
        actions: [{ text: "Fry onion." }],
        minutes: 5,
        dishes: [1],
        uses: [{ food: "Onion", fromStep: 0, dishes: [{ dish: 1, amount: { quantity: 110, unit: "g" } }] }]
      })
    ]
    assert.deepStrictEqual(excessFromStepAmounts({ steps }), [
      { fromStep: 0, food: "Onion", unit: "g", made: 200, taken: 230, steps: [1, 2] }
    ])

    const [first] = steps
    if (first === undefined) throw new Error("expected first step")
    const exact = [
      first,
      step({
        title: "Soup",
        actions: [{ text: "Fry onion." }],
        minutes: 5,
        dishes: [0],
        uses: [{ food: "Onion", fromStep: 0, dishes: [{ dish: 0, amount: { quantity: 200, unit: "g" } }] }]
      })
    ]
    assert.deepStrictEqual(excessFromStepAmounts({ steps: exact }), [])
  })
})
