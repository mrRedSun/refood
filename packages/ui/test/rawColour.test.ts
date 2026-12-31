import { describe, expect, it } from "vitest"

const sources: Readonly<Record<string, string>> = import.meta.glob(
  ["../src/**/*.{ts,tsx}", "../playground/**/*.{ts,tsx}", "!../src/theme/tokens.ts"],
  { query: "?raw", import: "default", eager: true }
)

const rawColour = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/i
const defaultPalette =
  /\b(?:bg|text|border|ring|fill|stroke|from|to|via|outline|divide|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white)\b/
const emoji = /\p{Extended_Pictographic}/u

describe("colour and icon discipline", () => {
  it("finds the sources", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(10)
  })

  it.each(Object.entries(sources))("%s uses theme roles only", (_path, source) => {
    expect(source).not.toMatch(rawColour)
    expect(source).not.toMatch(defaultPalette)
  })

  it.each(Object.entries(sources))("%s has no emoji", (_path, source) => {
    expect(source).not.toMatch(emoji)
  })
})
