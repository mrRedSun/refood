import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { PrepStep, strayDoneWhen } from "../src/index.ts"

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
