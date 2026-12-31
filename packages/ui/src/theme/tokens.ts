/**
 * refood design tokens. This file and nothing else holds raw colour values: components refer to
 * roles (`surface`, `text-muted`, `accent`) through Tailwind utilities that read the CSS variables
 * that `themeRules` defines.
 */

export const themeNames = ["light", "dark", "pink"] as const
export type ThemeName = (typeof themeNames)[number]

/** Colour roles. Every theme gives each of them a value. */
export const colorTokens = [
  /** The canvas behind everything. */
  "bg",
  /** Raised planes set on the canvas: cards, groups, sheets. */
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

/**
 * The translucent material of layers that float over content. The fills let what scrolls beneath show
 * through, blurred; they are used through the `glass` utilities of styles.css, which also make them
 * solid where transparency is unwanted or cannot be drawn.
 */
export const materialTokens = [
  /** Bars and docks: tab bar, top bar, toolbar, composer. */
  "surface-glass",
  /** Layers that are read: sheets, dialogs, side panels, popovers. */
  "surface-glass-strong",
  /** The hairline that bounds a glass layer. */
  "border-glass",
  /** The light caught by the top edge of a glass layer. */
  "highlight"
] as const
export type MaterialToken = (typeof materialTokens)[number]

/** Elevation tiers, from a small control to a modal sheet. */
export const shadowTokens = ["raised", "card", "floating", "popover", "sheet"] as const
export type ShadowToken = (typeof shadowTokens)[number]

export interface Theme {
  readonly name: ThemeName
  readonly colorScheme: "light" | "dark"
  readonly colors: Readonly<Record<ColorToken, string>>
  readonly materials: Readonly<Record<MaterialToken, string>>
  readonly shadows: Readonly<Record<ShadowToken, string>>
}

const light: Theme = {
  name: "light",
  colorScheme: "light",
  colors: {
    bg: "#f4f4f5",
    surface: "#ffffff",
    "surface-muted": "#ebebed",
    "surface-pressed": "#e0e0e3",
    text: "#0d0d0d",
    "text-muted": "#54545b",
    border: "#e4e4e7",
    "border-strong": "#83838a",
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
  materials: {
    "surface-glass": "rgb(255 255 255 / 0.8)",
    "surface-glass-strong": "rgb(255 255 255 / 0.92)",
    "border-glass": "rgb(20 20 30 / 0.1)",
    highlight: "rgb(255 255 255 / 0.95)"
  },
  shadows: {
    raised: "0 1px 2px rgb(20 20 30 / 0.08), 0 1px 1px rgb(20 20 30 / 0.04)",
    card: "0 1px 2px rgb(20 20 30 / 0.06), 0 4px 16px -4px rgb(20 20 30 / 0.1)",
    floating: "0 2px 6px rgb(20 20 30 / 0.08), 0 12px 32px -6px rgb(20 20 30 / 0.2)",
    popover: "0 4px 12px rgb(20 20 30 / 0.1), 0 24px 56px -12px rgb(20 20 30 / 0.28)",
    sheet: "0 -2px 8px rgb(20 20 30 / 0.06), 0 -12px 48px -4px rgb(20 20 30 / 0.2)"
  }
}

const dark: Theme = {
  name: "dark",
  colorScheme: "dark",
  colors: {
    bg: "#161618",
    surface: "#232326",
    "surface-muted": "#2e2e32",
    "surface-pressed": "#39393e",
    text: "#f2f2f2",
    "text-muted": "#bdbdc2",
    border: "#35353a",
    "border-strong": "#8c8c92",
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
  materials: {
    "surface-glass": "rgb(38 38 42 / 0.82)",
    "surface-glass-strong": "rgb(38 38 42 / 0.93)",
    "border-glass": "rgb(255 255 255 / 0.1)",
    highlight: "rgb(255 255 255 / 0.2)"
  },
  shadows: {
    raised: "0 1px 2px rgb(0 0 0 / 0.4)",
    card: "0 1px 2px rgb(0 0 0 / 0.4), 0 6px 18px -4px rgb(0 0 0 / 0.45)",
    floating: "0 2px 8px rgb(0 0 0 / 0.4), 0 14px 36px -6px rgb(0 0 0 / 0.6)",
    popover: "0 4px 12px rgb(0 0 0 / 0.45), 0 24px 56px -12px rgb(0 0 0 / 0.7)",
    sheet: "0 -2px 8px rgb(0 0 0 / 0.35), 0 -12px 48px -4px rgb(0 0 0 / 0.6)"
  }
}

/** Pretty Pink: blush paper, berry ink, one raspberry accent. No gradients. */
const pink: Theme = {
  name: "pink",
  colorScheme: "light",
  colors: {
    bg: "#fdf0f4",
    surface: "#ffffff",
    "surface-muted": "#f9e4eb",
    "surface-pressed": "#f2d5df",
    text: "#2b1621",
    "text-muted": "#6a3c50",
    border: "#f1d6df",
    "border-strong": "#a96d82",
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
  materials: {
    "surface-glass": "rgb(255 248 250 / 0.78)",
    "surface-glass-strong": "rgb(255 250 251 / 0.92)",
    "border-glass": "rgb(122 32 69 / 0.14)",
    highlight: "rgb(255 255 255 / 0.95)"
  },
  shadows: {
    raised: "0 1px 2px rgb(122 32 69 / 0.1)",
    card: "0 1px 2px rgb(122 32 69 / 0.07), 0 4px 16px -4px rgb(122 32 69 / 0.13)",
    floating: "0 2px 6px rgb(122 32 69 / 0.09), 0 12px 32px -6px rgb(122 32 69 / 0.24)",
    popover: "0 4px 12px rgb(122 32 69 / 0.12), 0 24px 56px -12px rgb(122 32 69 / 0.32)",
    sheet: "0 -2px 8px rgb(122 32 69 / 0.07), 0 -12px 48px -4px rgb(122 32 69 / 0.22)"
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

/** What a glass layer may carry, and what may lie behind it. */
export interface GlassPairs {
  readonly material: "surface-glass" | "surface-glass-strong"
  readonly backdrops: readonly ColorToken[]
  /** Held to 4.5:1. */
  readonly text: readonly ColorToken[]
  /** Held to 3:1. */
  readonly nonText: readonly ColorToken[]
}

const calmBackdrops = ["bg", "surface", "surface-muted", "accent-soft"] as const
/** Solid fills and dark or bright text scroll under the bars too, and stand for photos. */
const anyBackdrop = [...calmBackdrops, "primary", "text", "accent"] as const

/**
 * `text` and `text-muted` read on glass over anything. Accent and danger text, and control outlines,
 * belong on `glass` only over calm content, or on `glass-strong`.
 */
export const glassPairs: readonly GlassPairs[] = [
  { material: "surface-glass", backdrops: anyBackdrop, text: ["text", "text-muted"], nonText: ["focus"] },
  {
    material: "surface-glass",
    backdrops: calmBackdrops,
    text: ["accent", "danger", "success"],
    nonText: ["primary"]
  },
  {
    material: "surface-glass-strong",
    backdrops: anyBackdrop,
    text: ["text", "text-muted", "accent", "danger"],
    nonText: ["focus", "primary"]
  },
  { material: "surface-glass-strong", backdrops: calmBackdrops, text: ["success"], nonText: ["border-strong"] }
]

/** Theme-independent scales, emitted once on `:root`. */
const systemSans =
  'ui-sans-serif, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'

/** Fixel first; the `Fallback` faces of fonts.css stand in for it, at its size, while it loads. */
export const fontFamily = {
  sans: `"Fixel Text", "Fixel Text Fallback", "Fixel Text Fallback Android", ${systemSans}`,
  /** Set on the `title` and `display` text styles, by styles.css. */
  display: `"Fixel Display", "Fixel Display Fallback", "Fixel Display Fallback Android", ${systemSans}`,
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
  title: { size: "1.375rem", lineHeight: "1.75rem", weight: 700, tracking: "-0.02em" },
  display: { size: "1.875rem", lineHeight: "2.25rem", weight: 700, tracking: "-0.02em" }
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

/**
 * How strongly a glass layer blurs what lies behind it, and how much it lifts that colour so the
 * layer does not turn grey.
 */
export const blurTokens = ["sm", "md", "lg"] as const
export type BlurToken = (typeof blurTokens)[number]

export const blur: Readonly<Record<BlurToken, string>> = { sm: "8px", md: "20px", lg: "32px" }

export const glassSaturation = "1.8"

/** The spacing unit; Tailwind multiplies it (`p-4` is 4 units, 16px). */
export const spacingUnit = "0.25rem"

/** The smallest touch target, in CSS pixels. */
export const minTouchTarget = 44
