import {
  colorTokens,
  fontFamily,
  radius,
  radiusTokens,
  shadowTokens,
  spacingUnit,
  themeNames,
  themes,
  typeScale,
  typeScaleTokens,
  type Theme
} from "./tokens.ts"

/** The CSS variable that carries a token, e.g. `--rf-color-text-muted`. */
export const cssVariable = {
  color: (token: string) => `--rf-color-${token}`,
  shadow: (token: string) => `--rf-shadow-${token}`,
  radius: (token: string) => `--rf-radius-${token}`,
  text: (token: string) => `--rf-text-${token}`,
  leading: (token: string) => `--rf-leading-${token}`,
  weight: (token: string) => `--rf-weight-${token}`,
  tracking: (token: string) => `--rf-tracking-${token}`
} as const

/** CSS declarations for one theme, keyed by variable name. */
export const themeVariables = (theme: Theme): ReadonlyMap<string, string> =>
  new Map([
    ...colorTokens.map((token) => [cssVariable.color(token), theme.colors[token]] as const),
    ...shadowTokens.map((token) => [cssVariable.shadow(token), theme.shadows[token]] as const)
  ])

/** CSS declarations that every theme shares. */
export const sharedVariables = (): ReadonlyMap<string, string> =>
  new Map([
    ["--rf-font-sans", fontFamily.sans],
    ["--rf-font-mono", fontFamily.mono],
    ["--rf-spacing", spacingUnit],
    ...radiusTokens.map((token) => [cssVariable.radius(token), radius[token]] as const),
    ...typeScaleTokens.flatMap((token) => {
      const step = typeScale[token]
      return [
        [cssVariable.text(token), step.size],
        [cssVariable.leading(token), step.lineHeight],
        [cssVariable.weight(token), String(step.weight)],
        [cssVariable.tracking(token), step.tracking]
      ] as const
    })
  ])

const block = (selector: string, declarations: ReadonlyMap<string, string>, extra = ""): string =>
  `${selector}{${extra}${[...declarations].map(([name, value]) => `${name}:${value};`).join("")}}`

/**
 * The stylesheet behind every theme. Light is the default on `:root`; `data-theme` on any ancestor
 * switches the subtree, so a theme change is one attribute and needs no re-render of components.
 */
export const themeStylesheet = (): string =>
  [
    block(":root", sharedVariables()),
    block(":root", themeVariables(themes.light), "color-scheme:light;"),
    ...themeNames.map((name) =>
      block(`[data-theme="${name}"]`, themeVariables(themes[name]), `color-scheme:${themes[name].colorScheme};`)
    )
  ].join("\n")
