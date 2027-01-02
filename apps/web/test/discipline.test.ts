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
const workerSources = ["../src/offline/sw.ts", "../src/offline/worker.ts"]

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

// One family of soft squares (packages/ui/src/theme/tokens.ts): only a circle by nature is round. Each
// is counted where it is drawn, so a pill added beside one fails too.
const round = /rounded(?:-[a-z]{1,2})?-(?:full\b|\[\d{3,})|var\(--(?:rf-)?radius-full\)/g
const circles: Readonly<Record<string, number>> = {
  // A picture of a person, and the badge on it.
  "ui/components/Avatar.tsx": 1,
  "web/profile/picture/ProfilePicture.tsx": 2,
  "web/profile/picture/Cropper.tsx": 1,
  "web/profile/HouseholdSection.tsx": 1,
  "web/features/plan/people.tsx": 1,
  // Check and radio marks, and the switch with its knob.
  "ui/components/CheckRow.tsx": 1,
  "ui/components/Chip.tsx": 2,
  "web/features/recipes/parts/IngredientList.tsx": 1,
  "web/features/recipes/views/AddRecipeSheet.tsx": 1,
  // The sheet's handle, a dot, and a progress line.
  "ui/components/Sheet.tsx": 1,
  "web/features/chat/ChatDock.tsx": 1,
  "web/features/plan/DayStrip.tsx": 1,
  "web/features/plan/SlotSheet.tsx": 1,
  "web/features/chat/cards/ImportJobCard.tsx": 1
}
const named = (path: string): string => path.replace(/^.*\/packages\/ui\/src\//, "ui/").replace(/^\.\.\/src\//, "web/")

describe("web app discipline", () => {
  it("finds the sources", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20)
  })

  it.each(Object.entries(sources))("%s uses theme roles, no emoji, and the ui icons", (path, source) => {
    expect(source).not.toMatch(rawColour)
    expect(source).not.toMatch(defaultPalette)
    expect(source).not.toMatch(emoji)
    // The service worker stands between the page and the network, so it is the one that fetches.
    if (!workerSources.includes(path)) expect(source).not.toMatch(directFetch)
    expect(source).not.toMatch(unknownVariant)
  })

  it.each(Object.entries({ ...sources, ...uiSources }))("%s inserts no inline <style>", (_path, source) => {
    // Comments may name what the code avoids.
    expect(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")).not.toMatch(inlineStyle)
  })

  it.each(Object.entries({ ...sources, ...uiSources }))("%s draws no pill", (path, source) => {
    expect([...source.matchAll(round)]).toHaveLength(circles[named(path)] ?? 0)
  })
})
