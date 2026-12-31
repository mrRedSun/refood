/**
 * refood design tokens. This file and nothing else holds raw colour values: components refer to
 * roles (`surface`, `text-muted`, `accent`) through Tailwind utilities that read the CSS variables
 * emitted by `themeStylesheet`.
 */

export const themeNames = ["light", "dark", "pink"] as const
export type ThemeName = (typeof themeNames)[number]

/** Colour roles. Every theme gives each of them a value. */
export const colorTokens = [
  /** The page behind everything. */
  "bg",
  /** Raised planes: sheets, cards, the tab bar. */
  "surface",
  /** Filled controls and the Member's chat bubble. */
  "surface-muted",
  /** A pressed or hovered filled control. */
  "surface-pressed",
  "text",
  "text-muted",
  /** Hairline separators; decorative, so they carry no contrast requirement. */
  "border",
  /** Outlines that identify a control, held to 3:1. */
  "border-strong",
  /** The one filled action on a screen. */
  "primary",
  "on-primary",
  /** Links, the active timer, selected states. */
  "accent",
  "on-accent",
  /** Tinted background of a selected chip or segment. */
  "accent-soft",
  "on-accent-soft",
  "success",
  "danger",
  "focus",
  /** Behind a sheet. */
  "scrim"
] as const
export type ColorToken = (typeof colorTokens)[number]

export const shadowTokens = ["raised", "sheet"] as const
export type ShadowToken = (typeof shadowTokens)[number]

export interface Theme {
  readonly name: ThemeName
  readonly colorScheme: "light" | "dark"
  readonly colors: Readonly<Record<ColorToken, string>>
  readonly shadows: Readonly<Record<ShadowToken, string>>
}

const light: Theme = {
  name: "light",
  colorScheme: "light",
  colors: {
    bg: "#ffffff",
    surface: "#ffffff",
    "surface-muted": "#f3f3f3",
    "surface-pressed": "#e8e8e8",
    text: "#0d0d0d",
    "text-muted": "#5d5d5d",
    border: "#e6e6e6",
    "border-strong": "#8a8a8a",
    primary: "#0d0d0d",
    "on-primary": "#ffffff",
    accent: "#0b7350",
    "on-accent": "#ffffff",
    "accent-soft": "#e6f3ed",
    "on-accent-soft": "#075a3e",
    success: "#0b7350",
    danger: "#c0291b",
    focus: "#2160d8",
    scrim: "rgb(0 0 0 / 0.32)"
  },
  shadows: {
    raised: "0 1px 2px rgb(0 0 0 / 0.06), 0 1px 1px rgb(0 0 0 / 0.04)",
    sheet: "0 -8px 32px rgb(0 0 0 / 0.12)"
  }
}

const dark: Theme = {
  name: "dark",
  colorScheme: "dark",
  colors: {
    bg: "#1c1c1c",
    surface: "#262626",
    "surface-muted": "#303030",
    "surface-pressed": "#3b3b3b",
    text: "#f2f2f2",
    "text-muted": "#b1b1b1",
    border: "#363636",
    "border-strong": "#8c8c8c",
    primary: "#f2f2f2",
    "on-primary": "#141414",
    accent: "#5fcf9f",
    "on-accent": "#0b2219",
    "accent-soft": "#1d3a2e",
    "on-accent-soft": "#a3e9c9",
    success: "#5fcf9f",
    danger: "#ff8a7f",
    focus: "#82adff",
    scrim: "rgb(0 0 0 / 0.56)"
  },
  shadows: {
    raised: "0 1px 2px rgb(0 0 0 / 0.4)",
    sheet: "0 -8px 32px rgb(0 0 0 / 0.5)"
  }
}

/** Pretty Pink: blush paper, berry ink, one raspberry accent. No gradients. */
const pink: Theme = {
  name: "pink",
  colorScheme: "light",
  colors: {
    bg: "#fff7f9",
    surface: "#ffffff",
    "surface-muted": "#fbeaef",
    "surface-pressed": "#f5dce4",
    text: "#2b1621",
    "text-muted": "#74465a",
    border: "#f2dbe3",
    "border-strong": "#b07589",
    primary: "#9e2f5b",
    "on-primary": "#ffffff",
    accent: "#a8325f",
    "on-accent": "#ffffff",
    "accent-soft": "#fadde7",
    "on-accent-soft": "#7a2045",
    success: "#2c7049",
    danger: "#b42318",
    focus: "#7a2045",
    scrim: "rgb(43 22 33 / 0.32)"
  },
  shadows: {
    raised: "0 1px 2px rgb(122 32 69 / 0.08)",
    sheet: "0 -8px 32px rgb(122 32 69 / 0.14)"
  }
}

export const themes: Readonly<Record<ThemeName, Theme>> = { light, dark, pink }

/** Text and background pairs that must reach 4.5:1 (WCAG AA for body text). */
export const textPairs: readonly (readonly [foreground: ColorToken, background: ColorToken])[] = [
  ["text", "bg"],
  ["text", "surface"],
  ["text", "surface-muted"],
  ["text", "surface-pressed"],
  ["text-muted", "bg"],
  ["text-muted", "surface"],
  ["text-muted", "surface-muted"],
  ["on-primary", "primary"],
  ["on-accent", "accent"],
  ["on-accent-soft", "accent-soft"],
  ["accent", "bg"],
  ["accent", "surface"],
  ["success", "bg"],
  ["success", "surface"],
  ["danger", "bg"],
  ["danger", "surface"],
  ["danger", "surface-muted"]
]

/** Icons, control outlines and focus rings, which must reach 3:1 against what they sit on. */
export const nonTextPairs: readonly (readonly [foreground: ColorToken, background: ColorToken])[] = [
  ["border-strong", "bg"],
  ["border-strong", "surface"],
  ["primary", "bg"],
  ["primary", "surface"],
  ["accent", "surface-muted"],
  ["focus", "bg"],
  ["focus", "surface"],
  ["focus", "surface-muted"]
]

/** Theme-independent scales, emitted once on `:root`. */
export const fontFamily = {
  sans: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'
} as const

export const typeScaleTokens = ["caption", "footnote", "callout", "body", "headline", "title", "display"] as const
export type TypeScaleToken = (typeof typeScaleTokens)[number]

export interface TypeStep {
  readonly size: string
  readonly lineHeight: string
  readonly weight: number
  readonly tracking: string
}

export const typeScale: Readonly<Record<TypeScaleToken, TypeStep>> = {
  caption: { size: "0.75rem", lineHeight: "1rem", weight: 500, tracking: "0.01em" },
  footnote: { size: "0.8125rem", lineHeight: "1.125rem", weight: 400, tracking: "0" },
  callout: { size: "0.9375rem", lineHeight: "1.375rem", weight: 400, tracking: "0" },
  body: { size: "1rem", lineHeight: "1.5rem", weight: 400, tracking: "-0.005em" },
  headline: { size: "1.0625rem", lineHeight: "1.5rem", weight: 600, tracking: "-0.01em" },
  title: { size: "1.375rem", lineHeight: "1.75rem", weight: 600, tracking: "-0.015em" },
  display: { size: "1.875rem", lineHeight: "2.25rem", weight: 600, tracking: "-0.02em" }
}

export const radiusTokens = ["sm", "md", "lg", "xl", "sheet", "full"] as const
export type RadiusToken = (typeof radiusTokens)[number]

export const radius: Readonly<Record<RadiusToken, string>> = {
  sm: "0.5rem",
  md: "0.75rem",
  lg: "1rem",
  xl: "1.5rem",
  sheet: "1.75rem",
  full: "9999px"
}

/** The spacing unit; Tailwind multiplies it (`p-4` is 4 units, 16px). */
export const spacingUnit = "0.25rem"

/** The smallest touch target, in CSS pixels. */
export const minTouchTarget = 44
