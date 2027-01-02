/**
 * refood design tokens. This file and nothing else holds raw colour values: components refer to
 * roles (`surface`, `text-muted`, `accent`) through Tailwind utilities that read the CSS variables
 * that `themeRules` defines.
 */

export const themeNames = ["light", "dark", "pink", "pink-dark"] as const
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
  /** The raised pill under the selected segment, tab or destination, and what is written on it. */
  "selected",
  "on-selected",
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
  /** The yellow marker behind the chosen ingredient, in the list and in the steps. */
  "mark",
  /** The unfilled part of a timer ring, and the waiting parts of a Recipe's line of time. */
  "track",
  /** Tinted background of a selected chip or segment. */
  "accent-soft",
  "on-accent-soft",
  "success",
  "danger",
  /** Tinted background of something running low: worth noticing, not yet a problem. */
  "warning-soft",
  "on-warning-soft",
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

/**
 * The picture behind the whole app. The glass and the cards over it are translucent, so contrast is
 * held against the darkest and the brightest colour the picture shows where content can lie on it.
 */
export interface Backdrop {
  readonly darkest: string
  readonly brightest: string
}

/** The pictures a theme can be shown over. `original` is each theme's own, and its default. */
export const backgroundNames = ["original", "aurora", "bokeh", "dusk"] as const
export type BackgroundName = (typeof backgroundNames)[number]

/**
 * A picture made for one theme, so the theme's text reads over it. `styles.css` draws the original
 * from `backgrounds/<theme>.svg` and any other from `backgrounds/<theme>-<name>.svg`.
 */
export interface Background {
  readonly name: BackgroundName
  readonly backdrop: Backdrop
}

export interface Theme {
  readonly name: ThemeName
  readonly colorScheme: "light" | "dark"
  readonly colors: Readonly<Record<ColorToken, string>>
  readonly materials: Readonly<Record<MaterialToken, string>>
  readonly shadows: Readonly<Record<ShadowToken, string>>
  /** The pictures the Member can pick from, the theme's own first. */
  readonly backgrounds: readonly [Background, ...Background[]]
}

const light: Theme = {
  name: "light",
  colorScheme: "light",
  colors: {
    bg: "#f2f5f2",
    surface: "rgb(255 255 255 / 0.72)",
    "surface-muted": "rgb(232 238 234 / 0.86)",
    "surface-pressed": "rgb(220 228 222 / 0.86)",
    selected: "#ffffff",
    "on-selected": "#16201a",
    text: "#16201a",
    "text-muted": "#4f5c55",
    border: "rgb(22 32 26 / 0.1)",
    "border-strong": "#748279",
    primary: "#16201a",
    "on-primary": "#f2f5f2",
    accent: "#1d6a45",
    "on-accent": "#ffffff",
    mark: "#ffd75e",
    track: "#c5dccf",
    "accent-soft": "#e2efe8",
    "on-accent-soft": "#12523a",
    success: "#1d6a45",
    danger: "#c0291b",
    "warning-soft": "#fdedc4",
    "on-warning-soft": "#6d4a00",
    focus: "#2160d8",
    scrim: "rgb(0 0 0 / 0.32)"
  },
  materials: {
    "surface-glass": "rgb(255 255 255 / 0.82)",
    "surface-glass-strong": "rgb(255 255 255 / 0.92)",
    "border-glass": "rgb(20 20 30 / 0.1)",
    highlight: "rgb(255 255 255 / 0.95)"
  },
  backgrounds: [{ name: "original", backdrop: { darkest: "#9fb0e6", brightest: "#ffffff" } }],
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
    bg: "#0f1411",
    surface: "rgb(16 22 20 / 0.82)",
    "surface-muted": "rgb(30 40 36 / 0.86)",
    "surface-pressed": "rgb(40 52 46 / 0.9)",
    selected: "#19201b",
    "on-selected": "#ecf2ed",
    text: "#ecf2ed",
    "text-muted": "#adb9b1",
    border: "rgb(255 255 255 / 0.1)",
    "border-strong": "#7d8c82",
    primary: "#ecf2ed",
    "on-primary": "#0f1411",
    accent: "#7fd0a0",
    "on-accent": "#0f1411",
    mark: "#6b5510",
    track: "#2a4a38",
    "accent-soft": "#1f3a2b",
    "on-accent-soft": "#b4e8c8",
    success: "#7fd0a0",
    danger: "#ff8a7f",
    "warning-soft": "#3b3012",
    "on-warning-soft": "#f2d489",
    focus: "#82adff",
    scrim: "rgb(0 0 0 / 0.56)"
  },
  materials: {
    "surface-glass": "rgb(16 22 20 / 0.84)",
    "surface-glass-strong": "rgb(16 22 20 / 0.92)",
    "border-glass": "rgb(255 255 255 / 0.1)",
    highlight: "rgb(255 255 255 / 0.2)"
  },
  backgrounds: [{ name: "original", backdrop: { darkest: "#04050f", brightest: "#7fe7ff" } }],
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
    surface: "rgb(255 255 255 / 0.72)",
    "surface-muted": "rgb(249 228 235 / 0.8)",
    "surface-pressed": "rgb(242 213 223 / 0.86)",
    selected: "#ffffff",
    "on-selected": "#2b1621",
    text: "#2b1621",
    "text-muted": "#6a3c50",
    border: "rgb(122 32 69 / 0.12)",
    "border-strong": "#a96d82",
    primary: "#3a1b29",
    "on-primary": "#fdf0f4",
    accent: "#a8325f",
    "on-accent": "#ffffff",
    mark: "#ffd36e",
    track: "#f3c8d7",
    "accent-soft": "#fadde7",
    "on-accent-soft": "#7a2045",
    success: "#2c7049",
    danger: "#b42318",
    "warning-soft": "#fcebc6",
    "on-warning-soft": "#6f4500",
    focus: "#7a2045",
    scrim: "rgb(43 22 33 / 0.32)"
  },
  materials: {
    "surface-glass": "rgb(255 248 250 / 0.8)",
    "surface-glass-strong": "rgb(255 250 251 / 0.92)",
    "border-glass": "rgb(122 32 69 / 0.14)",
    highlight: "rgb(255 255 255 / 0.95)"
  },
  backgrounds: [{ name: "original", backdrop: { darkest: "#e59ac0", brightest: "#ffffff" } }],
  shadows: {
    raised: "0 1px 2px rgb(122 32 69 / 0.1)",
    card: "0 1px 2px rgb(122 32 69 / 0.07), 0 4px 16px -4px rgb(122 32 69 / 0.13)",
    floating: "0 2px 6px rgb(122 32 69 / 0.09), 0 12px 32px -6px rgb(122 32 69 / 0.24)",
    popover: "0 4px 12px rgb(122 32 69 / 0.12), 0 24px 56px -12px rgb(122 32 69 / 0.32)",
    sheet: "0 -2px 8px rgb(122 32 69 / 0.07), 0 -12px 48px -4px rgb(122 32 69 / 0.22)"
  }
}

/**
 * Midnight Pink: Pretty Pink in the evening. Plum planes that lighten as they rise, blush text, and one
 * rose for what is chosen or pressed. Danger leans orange and the focus ring lilac, so neither reads as it.
 */
/** Midnight Pink's pictures all keep between the same darkest and brightest colours. */
const midnight: Backdrop = { darkest: "#050216", brightest: "#d9a0ff" }

const pinkDark: Theme = {
  name: "pink-dark",
  colorScheme: "dark",
  colors: {
    bg: "#1c0d19",
    surface: "rgb(43 21 39 / 0.82)",
    "surface-muted": "rgb(60 31 54 / 0.86)",
    "surface-pressed": "rgb(76 42 69 / 0.9)",
    selected: "#652650",
    "on-selected": "#ffdbea",
    text: "#fcebf2",
    "text-muted": "#d3aec2",
    border: "rgb(255 210 232 / 0.12)",
    "border-strong": "#af7f9c",
    primary: "#ff9ec5",
    "on-primary": "#38091f",
    accent: "#ff9ec5",
    "on-accent": "#38091f",
    mark: "#735214",
    track: "#703659",
    "accent-soft": "#5f2349",
    "on-accent-soft": "#ffd6e7",
    success: "#86d6a4",
    danger: "#ff9170",
    "warning-soft": "#48340f",
    "on-warning-soft": "#f7d78a",
    focus: "#cdb0ff",
    scrim: "rgb(12 2 10 / 0.6)"
  },
  materials: {
    "surface-glass": "rgb(54 27 48 / 0.84)",
    "surface-glass-strong": "rgb(48 23 43 / 0.92)",
    "border-glass": "rgb(255 210 232 / 0.14)",
    highlight: "rgb(255 210 232 / 0.24)"
  },
  // Night pictures in the theme's own colours: glowing ribbons, an aurora, lights out of focus, and a
  // sun going down behind hills.
  backgrounds: [
    { name: "original", backdrop: midnight },
    { name: "aurora", backdrop: midnight },
    { name: "bokeh", backdrop: midnight },
    { name: "dusk", backdrop: midnight }
  ],
  shadows: dark.shadows
}

export const themes: Readonly<Record<ThemeName, Theme>> = { light, dark, pink, "pink-dark": pinkDark }

/** The picture a theme is shown over: the one picked, if the theme has it, or the theme's own. */
export const backgroundOf = (theme: ThemeName, picked: string | undefined): Background => {
  const { backgrounds } = themes[theme]
  return backgrounds.find((background) => background.name === picked) ?? backgrounds[0]
}

/** Text and background pairs that must reach 4.5:1 (WCAG AA for body text). */
export const textPairs: readonly (readonly [foreground: ColorToken, background: ColorToken])[] = [
  ["text", "bg"],
  ["text", "surface"],
  ["text", "surface-muted"],
  ["text", "surface-pressed"],
  ["text-muted", "bg"],
  ["text-muted", "surface"],
  ["text-muted", "surface-muted"],
  ["on-selected", "selected"],
  ["on-primary", "primary"],
  ["on-accent", "accent"],
  ["on-accent-soft", "accent-soft"],
  ["on-warning-soft", "warning-soft"],
  // The marked words of a step or an ingredient.
  ["text", "mark"],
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

/**
 * The colours of the dishes that have no photo, picked by the dish's name, so a Recipe keeps its own.
 * They are the same in every theme: each carries white text, as a photo does.
 */
export const dishColors = ["#7d1d3c", "#2c6a3f", "#8a4a10", "#1f5c6b", "#5b3a7e", "#99331f"] as const

/**
 * The colours of refood's logo, a bowl of borshch in half a beet on a dark tile. They are the same in
 * every theme: the tile carries the mark, so it reads on any page.
 */
export const logoColors = {
  tile: "#16201a",
  bowl: "#c22f6d",
  soup: "#e5487f",
  cream: "#fffaf0",
  leaf: "#7fd0a0"
} as const

/** What is laid over a photo, the same in every theme: the photo decides, not the page. */
export const photoColors = {
  /** Text and icons on the photo. */
  "on-photo": "#ffffff",
  /** The darkening at the foot of a photo, under its title. */
  "photo-shade": "rgb(22 10 10 / 0.66)",
  /**
   * A button or label on the photo, and its rim. Dark enough that white text reads over a white photo,
   * and a light rim that shows it over a black one.
   */
  "photo-button": "rgb(22 10 10 / 0.6)",
  "photo-rim": "rgb(255 255 255 / 0.3)",
  /** The one filled button on a photo. */
  "photo-action": "#ffffff",
  "on-photo-action": "#16201a"
} as const

/** Theme-independent scales, emitted once on `:root`. */
const systemSans =
  'ui-sans-serif, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'

/** Golos Text first; the `Fallback` faces of fonts.css stand in for it, at its size, while it loads. */
export const fontFamily = {
  sans: `"Golos Text", "Golos Text Fallback", "Golos Text Fallback Android", ${systemSans}`,
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'
} as const

export const typeScaleTokens = [
  "caption",
  "footnote",
  "callout",
  "body",
  "headline",
  "step",
  "title",
  "section",
  "display",
  "hero",
  "poster"
] as const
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
  body: { size: "1.0625rem", lineHeight: "1.625rem", weight: 400, tracking: "0" },
  headline: { size: "1.0625rem", lineHeight: "1.5rem", weight: 600, tracking: "-0.01em" },
  /** A step's title. */
  step: { size: "1.3125rem", lineHeight: "1.6875rem", weight: 700, tracking: "-0.022em" },
  title: { size: "1.375rem", lineHeight: "1.75rem", weight: 700, tracking: "-0.02em" },
  /** "Ingredients", "Method". */
  section: { size: "1.625rem", lineHeight: "2rem", weight: 700, tracking: "-0.022em" },
  display: { size: "1.875rem", lineHeight: "2.25rem", weight: 700, tracking: "-0.02em" },
  /** A Recipe's title on its photo. */
  hero: { size: "2.1875rem", lineHeight: "2.375rem", weight: 700, tracking: "-0.022em" },
  /** A Recipe's title beside its photo, on a desktop. */
  poster: { size: "3.375rem", lineHeight: "3.4375rem", weight: 700, tracking: "-0.032em" }
}

/**
 * One family of soft squares. What is pressed, typed into or floats takes its corner by its height:
 * `sm` for a mark under 32px (`rounded-tag`), `md` for a control of 32 to 44px (`rounded-control`),
 * `lg` for one of 48px or more (`rounded-tall`). Every card, dock, sheet and pane takes one corner,
 * `xl`, which `sheet` equals, and whatever is nested in it takes that corner less its inset. `full` is
 * for what is a circle by nature.
 */
export const radiusTokens = ["sm", "md", "lg", "xl", "sheet", "full"] as const
export type RadiusToken = (typeof radiusTokens)[number]

export const radius: Readonly<Record<RadiusToken, string>> = {
  sm: "0.5rem",
  md: "0.75rem",
  lg: "1rem",
  xl: "1.5rem",
  sheet: "1.5rem",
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
