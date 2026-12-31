import { assert, describe, it } from "@effect/vitest"
import { textBefore, watchRepetition, withoutRepetition } from "../src/Repetition.ts"

/** Where a repetition begins, when the text arrives in pieces of `size`. */
const found = (text: string, size: number): number | undefined => {
  const watch = watchRepetition()
  let at: number | undefined
  for (let from = 0; from < text.length && at === undefined; from += size) {
    at = watch.add(text.slice(from, from + size))
  }
  return at
}

const recipe = `## Омлет із зеленню

Інгредієнти:
- яйця — 3 шт
- молоко — 50 мл
- сіль — 2 г
- перець чорний мелений — 1 г
- вершкове масло — 10 г
- кріп — 5 г
- петрушка — 5 г

1. Збийте яйця з молоком, сіллю та перцем.
2. Розтопіть масло на пательні на середньому вогні.
3. Влийте суміш і готуйте 3 хвилини.
4. Посипте зеленню та складіть омлет навпіл.
5. Подавайте одразу, поки гарячий.`

const shopping = Array.from({ length: 40 }, (_, index) => `- [ ] item ${String(index)}: 100 g`).join("\n")

const list = [
  "Shopping for the week:",
  ...["milk", "eggs", "flour", "sugar", "salt", "butter", "cream", "rice", "oats", "honey", "yeast", "cocoa"].map(
    (name) => `- ${name}: 100 g`
  )
].join("\n")

const table = [
  "| Страва | Час, хв | Порції | Білки, г | Жири, г |",
  "|------------------|------------------|------------------|------------------|------------------|",
  "| Борщ             | 90               | 6                | 12               | 8                |",
  "| Деруни           | 40               | 4                | 7                | 15               |",
  "| Сирники          | 30               | 4                | 18               | 11               |",
  "| Голубці          | 80               | 6                | 14               | 12               |",
  "|                  |                  |                  |                  |                  |",
  "|                  |                  |                  |                  |                  |",
  "|                  |                  |                  |                  |                  |",
  "=".repeat(200),
  ".".repeat(120)
].join("\n")

const written = JSON.stringify({
  title: "Chicken and rice",
  ingredients: ["chicken", "rice", "water", "salt", "oil", "onion", "carrot", "garlic"].map((name) => ({
    name,
    quantity: 100,
    unit: "g"
  })),
  steps: Array.from({ length: 6 }, (_, index) => ({
    title: `Step ${String(index + 1)}`,
    text: "Stir and cook.",
    minutes: 5,
    heat: { _tag: "Hob", level: "medium" },
    uses: []
  }))
})

const phrase = "і тоді страва буде смачною та ароматною, "

describe("the repetition guard", () => {
  it("leaves recipes, lists, tables and Ukrainian text alone, however they arrive", () => {
    for (const text of [recipe, shopping, list, table, written, JSON.stringify(JSON.parse(written), null, 8)]) {
      for (const size of [1, 7, text.length]) {
        assert.strictEqual(found(text, size), undefined, text.slice(0, 40))
      }
    }
  })

  it("finds a phrase repeated in a row, across chunk borders, and says where it began", () => {
    const before = "Ось три вечері на тиждень.\n\n"
    const text = before + phrase.repeat(30)
    for (const size of [1, 5, 13, text.length]) {
      const at = found(text, size)
      assert.strictEqual(textBefore(text, at ?? -1), before.trim(), String(size))
    }
  })

  it("acts after a few repeats, not after the whole answer", () => {
    for (const [unit, most] of [
      [phrase, 5],
      ["the same again and again. ", 9],
      ["so ", 60],
      ["a", 170]
    ] as const) {
      let copies = 0
      const watch = watchRepetition()
      while (watch.add(unit) === undefined && copies < 1000) {
        copies += 1
      }
      assert.isBelow(copies, most, unit)
    }
  })

  it("finds rows of punctuation only when they go on and on", () => {
    assert.strictEqual(found("-".repeat(700), 3), undefined)
    assert.strictEqual(found(`Done. ${"!".repeat(900)}`, 3), 6)
  })

  it("does not leave half a word where the repetition is cut off", () => {
    assert.strictEqual(textBefore("Enjoy your meal", 9), "Enjoy")
    assert.strictEqual(textBefore("Enjoy your meal", 6), "Enjoy")
  })

  it("cleans a stored reply and leaves any other as it is", () => {
    assert.strictEqual(withoutRepetition(recipe), recipe)
    assert.strictEqual(withoutRepetition(`Готово. ${phrase.repeat(20)}`), "Готово.")
  })
})
