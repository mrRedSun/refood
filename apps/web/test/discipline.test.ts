import { describe, expect, it } from "vitest"

const sources: Readonly<Record<string, string>> = import.meta.glob(["../src/**/*.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true
})

const rawColour = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/i
const defaultPalette =
  /\b(?:bg|text|border|ring|fill|stroke|from|to|via|outline|divide|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white)\b/
const emoji = /\p{Extended_Pictographic}/u
const directFetch = /\bfetch\(|XMLHttpRequest|from "lucide-react"/

// The api serves the app with `style-src 'self'`, which blocks every inline <style>. motion inserts one
// for "popLayout" and for view transitions.
const inlineStyle = /<style\b|createElement\(["'`]style|popLayout|\b(?:AnimateView|animateView)\b|insertRule/
// Tailwind writes a container's upper bound as `@max-*:`; `max-@*:` compiles to nothing, silently.
const unknownVariant = /\bmax-@/
const uiSources: Readonly<Record<string, string>> = import.meta.glob(["../../../packages/ui/src/**/*.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true
})

describe("web app discipline", () => {
  it("finds the sources", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20)
  })

  it.each(Object.entries(sources))("%s uses theme roles, no emoji, and the ui icons", (_path, source) => {
    expect(source).not.toMatch(rawColour)
    expect(source).not.toMatch(defaultPalette)
    expect(source).not.toMatch(emoji)
    expect(source).not.toMatch(directFetch)
    expect(source).not.toMatch(unknownVariant)
  })

  it.each(Object.entries({ ...sources, ...uiSources }))("%s inserts no inline <style>", (_path, source) => {
    // Comments may name what the code avoids.
    expect(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")).not.toMatch(inlineStyle)
  })
})
