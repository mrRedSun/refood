import { describe, expect, it } from "vitest"
import styles from "../src/styles.css?raw"
import {
  colorTokens,
  composite,
  contrastRatio,
  cookingStepTone,
  glassPairs,
  materialTokens,
  nonTextPairs,
  shadowTokens,
  sharedVariables,
  textPairs,
  themeNames,
  themes,
  themeRules,
  themeVariables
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
    const colors = themes[name].colors
    it.each(textPairs.map(([fg, bg]) => [fg, bg] as const))("text %s on %s reaches 4.5:1", (fg, bg) => {
      const ratio = contrastRatio(colors[fg], colors[bg])
      expect(ratio, `${colors[fg]} on ${colors[bg]}`).toBeDefined()
      expect(ratio ?? 0).toBeGreaterThanOrEqual(4.5)
    })
    it.each(nonTextPairs.map(([fg, bg]) => [fg, bg] as const))("%s on %s reaches 3:1", (fg, bg) => {
      expect(contrastRatio(colors[fg], colors[bg]) ?? 0).toBeGreaterThanOrEqual(3)
    })
  })

  describe.each(themeNames)("%s glass contrast", (name) => {
    const { colors, materials } = themes[name]
    const cases = glassPairs.flatMap(({ material, backdrops, text, nonText }) =>
      backdrops.flatMap((backdrop) => [
        ...text.map((fg) => [fg, material, backdrop, 4.5] as const),
        ...nonText.map((fg) => [fg, material, backdrop, 3] as const)
      ])
    )
    it.each(cases)("%s on %s over %s reaches %s:1", (fg, material, backdrop, minimum) => {
      const seen = composite(materials[material], colors[backdrop])
      expect(seen, materials[material]).toBeDefined()
      expect(contrastRatio(colors[fg], seen ?? "") ?? 0, `${colors[fg]} on ${String(seen)}`).toBeGreaterThanOrEqual(
        minimum
      )
    })
  })

  it("composites a translucent fill over a colour", () => {
    expect(composite("rgb(255 255 255 / 0.5)", "#000000")).toBe("#808080")
    expect(composite("rgb(10 20 30 / 1)", "#ffffff")).toBe("#0a141e")
    expect(composite("#ffffff", "#000000")).toBeUndefined()
    expect(composite("rgb(0 0 0 / 0.5)", "black")).toBeUndefined()
  })

  /** The token a Tailwind colour utility such as `text-text-muted` or `bg-bg` reads. */
  const tokenOf = (utility: string) => {
    const token = colorTokens.find((name) => utility === `text-${name}` || utility === `bg-${name}`)
    if (token === undefined) throw new Error(`${utility} is not a colour token utility`)
    return token
  }

  describe.each(themeNames)("%s cooking steps", (name) => {
    const colors = themes[name].colors
    const parts = Object.entries(cookingStepTone).flatMap(([tone, { surface, label, text }]) => [
      [tone, label, surface] as const,
      [tone, text, surface] as const
    ])
    it.each(parts)("%s step: %s on %s reaches 4.5:1", (_tone, fg, bg) => {
      const ratio = contrastRatio(colors[tokenOf(fg)], colors[tokenOf(bg)])
      expect(ratio ?? 0).toBeGreaterThanOrEqual(4.5)
    })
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
