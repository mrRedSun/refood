import { assert, describe, it } from "@effect/vitest"
import { isUnaskedCured } from "../src/index.ts"

const smoked = "Філе грудинки курячої Ситий двір в/к"

describe("isUnaskedCured", () => {
  it("drops a marked title unless the line asks for that form", () => {
    for (const line of ["Chicken breast fillets", "Куряче філе", "Hamburger buns"]) {
      assert.isTrue(isUnaskedCured(line, smoked), line)
    }
    for (const line of ["Smoked chicken", "Копчена курка", "Bacon", "Ham", "Салямі", "Ковбаса в/к", "В’ялене м'ясо"]) {
      assert.isFalse(isUnaskedCured(line, smoked), line)
    }
  })

  it("reads each marker as a word of its own, and leaves other abbreviations alone", () => {
    for (const marker of ["в/к", "с/к", "х/к", "г/к", "с/в", "В/К"]) {
      assert.isTrue(isUnaskedCured("Скумбрія", `Скумбрія ${marker}, фасована`), marker)
    }
    for (const title of ["Паста томатна с/б", "Яловичина з/б", "Борошно в/ґ", "Сир в/у", "Риба с/м", "Морква"]) {
      assert.isFalse(isUnaskedCured("Риба", title), title)
    }
  })
})
