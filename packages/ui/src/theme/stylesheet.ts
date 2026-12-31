import {
  blur,
  blurTokens,
  colorTokens,
  dishColors,
  fontFamily,
  glassSaturation,
  materialTokens,
  photoColors,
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
  blur: (token: string) => `--rf-blur-${token}`,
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
    ...materialTokens.map((token) => [cssVariable.color(token), theme.materials[token]] as const),
    ...shadowTokens.map((token) => [cssVariable.shadow(token), theme.shadows[token]] as const)
  ])

/** CSS declarations that every theme shares. */
export const sharedVariables = (): ReadonlyMap<string, string> =>
  new Map([
    ["--rf-font-sans", fontFamily.sans],
    ["--rf-font-display", fontFamily.display],
    ["--rf-font-mono", fontFamily.mono],
    ["--rf-spacing", spacingUnit],
    ["--rf-glass-saturation", glassSaturation],
    ...dishColors.map((value, index) => [cssVariable.color(`dish-${String(index + 1)}`), value] as const),
    ...Object.entries(photoColors).map(([token, value]) => [cssVariable.color(token), value] as const),
    ...blurTokens.map((token) => [cssVariable.blur(token), blur[token]] as const),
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

/** One CSS rule, as `styles.css` receives it at build time. */
export interface ThemeRule {
  readonly selector: string
  readonly declarations: ReadonlyMap<string, string>
}

const themeRule = (selector: string, theme: Theme): ThemeRule => ({
  selector,
  declarations: new Map([["color-scheme", theme.colorScheme], ...themeVariables(theme)])
})

/**
 * The rules behind every theme. Light is the default on `:root`; `data-theme` on any ancestor
 * switches the subtree, so a theme change is one attribute and needs no re-render of components.
 * `tailwindPlugin.ts` writes them into the built stylesheet.
 */
export const themeRules = (): readonly ThemeRule[] => [
  { selector: ":root", declarations: sharedVariables() },
  themeRule(":root", themes.light),
  ...themeNames.map((name) => themeRule(`[data-theme="${name}"]`, themes[name]))
]
