import { Heat } from "@refood/domain"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { heatText } from "../src/features/recipes/model/heat.ts"
import { en } from "../src/i18n/en.ts"
import { uk } from "../src/i18n/uk.ts"

const heat = Schema.decodeUnknownSync(Heat)

describe("a step's heat in words", () => {
  it("names the air fryer in both languages, and the oven and hob as before", () => {
    expect(heatText(en.kitchen.history, heat({ _tag: "Oven", celsius: 200, appliance: "airFryer" }))).toBe(
      "air fryer 200 °C"
    )
    expect(heatText(uk.kitchen.history, heat({ _tag: "Oven", celsius: 200, appliance: "airFryer" }))).toBe(
      "аерогриль 200 °C"
    )
    expect(heatText(uk.kitchen.history, heat({ _tag: "Oven", celsius: 180 }))).toBe("духовка 180 °C")
    expect(heatText(en.kitchen.history, heat({ _tag: "Hob", level: "low" }))).toBe(en.kitchen.history.hob.low)
  })
})
