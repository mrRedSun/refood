import { themeNames, themes } from "@refood/ui"
import { describe, expect, it } from "vitest"
import {
  backgroundIn,
  parseStoredPreferences,
  withBackground,
  withTheme,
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

  it("keeps a picture for each theme, and the theme's own as no choice", () => {
    const picked = withBackground({ theme: "pink-dark", locale: "uk" }, "pink-dark", "aurora")
    expect(picked).toEqual({ theme: "pink-dark", locale: "uk", backgrounds: { "pink-dark": "aurora" } })
    expect(parseStoredPreferences(serializePreferences(picked))).toEqual(picked)
    expect(backgroundIn(picked, "pink-dark")).toBe("aurora")
    expect(backgroundIn(picked, "light")).toBe("original")
    expect(withTheme(picked, "light")).toEqual({ theme: "light", locale: "uk", backgrounds: { "pink-dark": "aurora" } })
    expect(withTheme(picked, "auto")).toEqual({ locale: "uk", backgrounds: { "pink-dark": "aurora" } })
    expect(withBackground(picked, "pink-dark", "original")).toEqual({ theme: "pink-dark", locale: "uk" })
  })

  it("shows the theme's own picture for one it does not know, and keeps the theme", () => {
    const stored = parseStoredPreferences('{"theme":"pink-dark","backgrounds":{"pink-dark":"meadow"}}')
    expect(stored.theme).toBe("pink-dark")
    expect(backgroundIn(stored, "pink-dark")).toBe("original")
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
