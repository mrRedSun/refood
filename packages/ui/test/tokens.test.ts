import { describe, expect, it } from "vitest"
import styles from "../src/styles.css?raw"

const pictures: Readonly<Record<string, string>> = import.meta.glob("../src/theme/backgrounds/*.svg", {
  query: "?raw",
  import: "default",
  eager: true
})
import {
  colorTokens,
  composite,
  contrastRatio,
  glassPairs,
  isTranslucent,
  relativeLuminance,
  materialTokens,
  nonTextPairs,
  photoColors,
  shadowTokens,
  sharedVariables,
  textPairs,
  themeNames,
  themes,
  themeRules,
  themeVariables,
  seenAs
} from "../src/index.ts"

describe("theme tokens", () => {
  it.each(themeNames)("%s defines every colour and shadow token", (name) => {
    const theme = themes[name]
    expect(theme.name).toBe(name)
    for (const token of colorTokens) expect(theme.colors[token].trim(), token).not.toBe("")
    for (const token of shadowTokens) expect(theme.shadows[token].trim(), token).not.toBe("")
    for (const token of materialTokens) expect(theme.materials[token].trim(), token).not.toBe("")
    expect(Object.keys(theme.colors).sort()).toEqual([...colorTokens].sort())
    expect(Object.keys(theme.materials).sort()).toEqual([...materialTokens].sort())
  })

  describe.each(themeNames)("%s contrast", (name) => {
    const { colors, backdrop } = themes[name]
    // A translucent fill is seen over the picture, alone or on a card.
    const shades = (token: (typeof colorTokens)[number]) => seenAs(colors[token], backdrop, colors.surface)
    it.each(textPairs.map(([fg, bg]) => [fg, bg] as const))("text %s on %s reaches 4.5:1", (fg, bg) => {
      for (const shade of shades(bg)) {
        const ratio = contrastRatio(colors[fg], shade)
        expect(ratio, `${colors[fg]} on ${shade}`).toBeDefined()
        expect(ratio ?? 0, `${colors[fg]} on ${shade}`).toBeGreaterThanOrEqual(4.5)
      }
    })
    it.each(nonTextPairs.map(([fg, bg]) => [fg, bg] as const))("%s on %s reaches 3:1", (fg, bg) => {
      for (const shade of shades(bg)) {
        expect(contrastRatio(colors[fg], shade) ?? 0, `${colors[fg]} on ${shade}`).toBeGreaterThanOrEqual(3)
      }
    })
    it("writes text and outlines opaque", () => {
      for (const [fg] of [...textPairs, ...nonTextPairs]) expect(isTranslucent(colors[fg]), fg).toBe(false)
    })
  })

  describe.each(themeNames)("%s glass contrast", (name) => {
    const { colors, materials, backdrop } = themes[name]
    const cases = glassPairs.flatMap(({ material, backdrops, text, nonText }) =>
      backdrops.flatMap((under) => [
        ...text.map((fg) => [fg, material, under, 4.5] as const),
        ...nonText.map((fg) => [fg, material, under, 3] as const)
      ])
    )
    it.each(cases)("%s on %s over %s reaches %s:1", (fg, material, under, minimum) => {
      for (const shade of seenAs(colors[under], backdrop, colors.surface)) {
        const seen = composite(materials[material], shade)
        expect(seen, materials[material]).toBeDefined()
        expect(contrastRatio(colors[fg], seen ?? "") ?? 0, `${colors[fg]} on ${String(seen)}`).toBeGreaterThanOrEqual(
          minimum
        )
      }
    })
    it("lays glass over the picture itself", () => {
      for (const shade of [backdrop.darkest, backdrop.brightest]) {
        const seen = composite(materials["surface-glass"], shade) ?? ""
        expect(contrastRatio(colors.text, seen) ?? 0, seen).toBeGreaterThanOrEqual(4.5)
      }
    })
  })

  describe.each(themeNames)("%s picture", (name) => {
    const picture = pictures[`../src/theme/backgrounds/${name}.svg`] ?? ""
    const { darkest, brightest } = themes[name].backdrop

    it("is drawn by the stylesheet", () => {
      expect(picture).toContain("<svg")
      expect(styles).toContain(`url("./theme/backgrounds/${name}.svg")`)
    })

    // Contrast is held against the picture's extremes, so the picture keeps to them.
    it("keeps every colour between its darkest and its brightest", () => {
      const low = relativeLuminance(darkest) ?? 0
      const high = relativeLuminance(brightest) ?? 1
      const colours = [...picture.matchAll(/#[0-9a-f]{6}\b/gi)].map((match) => match[0])
      expect(colours.length).toBeGreaterThan(5)
      for (const colour of colours) {
        const luminance = relativeLuminance(colour) ?? 0
        expect(luminance, colour).toBeGreaterThanOrEqual(low)
        expect(luminance, colour).toBeLessThanOrEqual(high)
      }
    })
  })

  // A label or a button on a photo carries white text and icons, over whatever the photo is.
  it.each(["#ffffff", "#000000", "#808080"])("reads on-photo on photo-button over a %s photo", (photo) => {
    const seen = composite(photoColors["photo-button"], photo) ?? ""
    expect(contrastRatio(photoColors["on-photo"], seen) ?? 0, seen).toBeGreaterThanOrEqual(4.5)
  })

  it("composites a translucent fill over a colour", () => {
    expect(composite("rgb(255 255 255 / 0.5)", "#000000")).toBe("#808080")
    expect(composite("rgb(10 20 30 / 1)", "#ffffff")).toBe("#0a141e")
    expect(composite("#ffffff", "#000000")).toBeUndefined()
    expect(composite("rgb(0 0 0 / 0.5)", "black")).toBeUndefined()
  })

  it("computes WCAG contrast", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5)
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2)
    expect(contrastRatio("#ffffff", "#ffffff")).toBe(1)
    expect(contrastRatio("rgb(0 0 0)", "#ffffff")).toBeUndefined()
  })
})

describe("stylesheet", () => {
  const referenced = [...styles.matchAll(/var\((--rf-[a-z0-9-]+)\)/g)].map((match) => match[1] ?? "")

  it("emits every variable that styles.css reads, for every theme", () => {
    expect(referenced.length).toBeGreaterThan(40)
    const shared = sharedVariables()
    for (const name of themeNames) {
      const declared = new Set([...themeVariables(themes[name]).keys(), ...shared.keys()])
      for (const variable of referenced) expect(declared.has(variable), `${name}: ${variable}`).toBe(true)
    }
  })

  it("maps every colour and shadow token to a Tailwind utility", () => {
    for (const token of colorTokens) expect(styles).toContain(`--color-${token}: var(--rf-color-${token});`)
    for (const token of shadowTokens) expect(styles).toContain(`--shadow-${token}: var(--rf-shadow-${token});`)
  })

  it.each(["glass", "glass-strong"])("makes %s solid without blur or with reduced transparency", (utility) => {
    const start = styles.indexOf(`@utility ${utility} {`)
    const rule = styles.slice(start, styles.indexOf("\n}\n", start))
    expect(rule).toContain("@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))")
    expect(rule).toContain("@media (prefers-reduced-transparency: reduce)")
    expect(rule.match(/background-color: var\(--rf-color-surface\);/g)).toHaveLength(2)
  })

  it("scopes each theme to its data-theme attribute", () => {
    for (const name of themeNames) {
      const rule = themeRules().find(({ selector }) => selector === `[data-theme="${name}"]`)
      expect(rule?.declarations.get("color-scheme")).toBe(themes[name].colorScheme)
      expect(rule?.declarations.get("--rf-color-accent")).toBe(themes[name].colors.accent)
    }
  })
})
