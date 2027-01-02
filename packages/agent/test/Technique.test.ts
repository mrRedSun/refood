import { assert, it } from "@effect/vitest"
import { technique } from "../src/skills/technique.ts"
import { techniqueRules } from "../src/skills/techniqueRules.ts"

it("numbers each rule once and marks the ones that are absolute or disputed", () => {
  const numbers = techniqueRules.map(({ id }) => id)
  assert.strictEqual(new Set(numbers).size, numbers.length)
  const marked = (standing: "safety" | "disputed") =>
    techniqueRules.flatMap((rule) => (rule.standing === standing ? [rule.id] : []))
  assert.deepStrictEqual(marked("safety"), [19, 31, 59])
  assert.deepStrictEqual(marked("disputed"), [46, 79])
})

it("gives the chef every rule on its own line, without its number", () => {
  const lines = technique.instructions.split("\n")
  for (const rule of techniqueRules) {
    assert.strictEqual(lines.filter((line) => line.includes(rule.practice)).length, 1, String(rule.id))
  }
  assert.notMatch(technique.instructions, /rule \d/iu)
})
