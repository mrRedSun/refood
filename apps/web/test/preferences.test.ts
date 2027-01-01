import { themeNames, themes } from "@refood/ui"
import { describe, expect, it } from "vitest"
import {
  parseStoredPreferences,
  resolveTheme,
  serializePreferences,
  themeColor
} from "../src/preferences/preferences.ts"

describe("stored preferences", () => {
  it("round-trips what the Member chose", () => {
    const chosen = { theme: "pink", locale: "uk" } as const
    expect(parseStoredPreferences(serializePreferences(chosen))).toEqual(chosen)
    expect(parseStoredPreferences(serializePreferences({ theme: "dark" }))).toEqual({ theme: "dark" })
    expect(parseStoredPreferences(serializePreferences({ theme: "pink-dark" }))).toEqual({ theme: "pink-dark" })
  })

  it("treats nothing, garbage or an unknown value as no choice", () => {
    expect(parseStoredPreferences(null)).toEqual({})
    expect(parseStoredPreferences("not json")).toEqual({})
    expect(parseStoredPreferences('{"theme":"neon"}')).toEqual({})
    expect(parseStoredPreferences("[]")).toEqual({})
  })

  it("follows the system until the Member picks a theme", () => {
    expect(resolveTheme(undefined, false)).toBe("light")
    expect(resolveTheme(undefined, true)).toBe("dark")
    expect(resolveTheme("pink", true)).toBe("pink")
    expect(resolveTheme("pink-dark", false)).toBe("pink-dark")
  })

  it.each(themeNames)("colours the browser chrome with %s's page background", (name) => {
    expect(themeColor(name)).toBe(themes[name].colors.bg)
  })
})
