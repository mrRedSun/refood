import { assert, describe, it } from "@effect/vitest"
import { leftOutParts } from "../src/index.ts"

const texts = (message: string, recorded: readonly string[], held: readonly string[] = []) =>
  leftOutParts(message, recorded, held).map(({ text }) => text)

const certain = (message: string, recorded: readonly string[], held: readonly string[] = []) =>
  leftOutParts(message, recorded, held).flatMap((part) => (part.certain ? [part.text] : []))

describe("leftOutParts", () => {
  it.each([
    ["Купили 400 г креветок. Паприка закінчується", ["креветки"], ["Паприка закінчується"]],
    ["Bought 400 g of shrimp. Paprika is running low.", ["shrimp"], ["Paprika is running low"]],
    ["купили молоко; паприка закінчується\nі ще дякую!", ["молоко"], ["паприка закінчується", "і ще дякую"]],
    ["купили молоко. паприка закінчується", ["молоко"], ["паприка закінчується"]],
    // A decimal and an abbreviation end no sentence.
    ["Bought 1.5 kg of flour and 0,5 l of milk", ["flour"], []],
    ["Купили 2 шт. лимонів, 200 г. сиру і 0,5 л. молока", ["молоко"], []],
    ["Купили сиру 200 г. Паприка закінчується", ["сир"], ["Паприка закінчується"]],
    // A part that speaks of a recorded food again is not left out.
    ["Купили 10 яєць. Два яйця вже з'їли.", ["яйця"], []],
    // Where no part names a recorded food, the names cannot be matched to the words at all.
    ["Got some spuds. Thanks!", ["potatoes"], []],
    ["паприка закінчується", ["паприка"], []]
  ])("reads %j with %j recorded", (message, recorded, left) => {
    assert.deepStrictEqual(texts(message, recorded), left)
  })

  it.each([
    ["Купили молоко. Паприка закінчується", ["молоко"], ["паприка"], ["Паприка закінчується"]],
    ["Bought milk. Paprika is running low", ["milk"], ["paprika"], ["Paprika is running low"]],
    ["Купили молоко. І ще 400 г креветок", ["молоко"], [], ["І ще 400 г креветок"]],
    ["Bought milk. Also 1.5kg of shrimp", ["milk"], [], ["Also 1.5kg of shrimp"]]
  ])("is certain of a food left out of %j", (message, recorded, held, left) => {
    assert.deepStrictEqual(certain(message, recorded, held), left)
  })

  it.each([
    "Купили молоко. Дякую!",
    "Купили молоко. Це все.",
    "Купили молоко. А паприка ще є?",
    "Bought milk. Is there any paprika left?",
    "Купили молоко. Буду вдома о 7 годині.",
    "Bought milk. That is all. Thank you!",
    "Bought milk. See you in 10 minutes."
  ])("is not certain that %j left a food out", (message) => {
    assert.deepStrictEqual(certain(message, ["milk", "молоко"], ["paprika", "паприка"]), [])
  })
})
