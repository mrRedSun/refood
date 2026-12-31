import { describe, expect, it } from "vitest"
import { countOf, formatDate, pluralForm } from "../src/i18n/plural.ts"

const servings = { one: "порція", few: "порції", many: "порцій", other: "порції" }

describe("plural forms", () => {
  it("uses all four Ukrainian forms", () => {
    expect(countOf("uk", 1, servings)).toBe("1 порція")
    expect(countOf("uk", 2, servings)).toBe("2 порції")
    expect(countOf("uk", 5, servings)).toBe("5 порцій")
    expect(countOf("uk", 21, servings)).toBe("21 порція")
    expect(countOf("uk", 1.5, servings)).toBe("1,5 порції")
  })

  it("falls back to other when a language has no few or many", () => {
    expect(pluralForm("en", 1, { one: "serving", other: "servings" })).toBe("serving")
    expect(pluralForm("en", 5, { one: "serving", other: "servings" })).toBe("servings")
    expect(pluralForm("uk", 5, { one: "раз", other: "рази" })).toBe("рази")
  })

  it("formats dates for the locale", () => {
    const date = new Date("2027-01-07T09:00:00Z")
    expect(formatDate("en", date)).toMatch(/2027/)
    expect(formatDate("uk", date)).toMatch(/січ/)
  })
})
