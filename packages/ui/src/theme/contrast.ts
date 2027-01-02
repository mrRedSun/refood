/** WCAG 2.x contrast ratio between two `#rrggbb` colours, or `undefined` if either is not one. */
export const contrastRatio = (foreground: string, background: string): number | undefined => {
  const a = relativeLuminance(foreground)
  const b = relativeLuminance(background)
  if (a === undefined || b === undefined) return undefined
  const [lighter, darker] = a > b ? [a, b] : [b, a]
  return (lighter + 0.05) / (darker + 0.05)
}

/**
 * The `#rrggbb` colour seen where a translucent fill, written `rgb` with an alpha, lies over an opaque one, or
 * `undefined` if either is not written that way. Blur only averages the backdrop, so compositing over
 * its most contrary colour is the worst case.
 */
export const composite = (fill: string, backdrop: string): string | undefined => {
  const over = /^rgb\((\d{1,3}) (\d{1,3}) (\d{1,3}) \/ (0|1|0?\.\d+)\)$/.exec(fill)
  const under = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(backdrop)
  if (over === null || under === null) return undefined
  const alpha = Number(over[4])
  const mixed = [1, 2, 3].map((index) =>
    Math.round(alpha * Number(over[index]) + (1 - alpha) * Number.parseInt(under[index] ?? "", 16))
  )
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`
}

/** Relative luminance of a `#rrggbb` colour, as WCAG defines it. */
export const relativeLuminance = (hex: string): number | undefined => {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (match === null) return undefined
  const [r, g, b] = [match[1], match[2], match[3]].map((part) => channel(Number.parseInt(part ?? "0", 16) / 255))
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}

const channel = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)

/** Whether a colour is written translucent: red, green and blue with an alpha under 1, as `composite` reads it. */
export const isTranslucent = (color: string): boolean => {
  const match = /^rgb\(\d{1,3} \d{1,3} \d{1,3} \/ (0|1|0?\.\d+)\)$/.exec(color)
  return match !== null && Number(match[1]) < 1
}

/**
 * The opaque colours a fill can be seen as. An opaque one is itself. A translucent one lies on the
 * theme's picture, which shows anything from its darkest to its brightest colour, either directly or
 * through a card (`under`); each of those is a case.
 */
export const seenAs = (
  color: string,
  backdrop: { readonly darkest: string; readonly brightest: string },
  under?: string
): readonly string[] => {
  if (!isTranslucent(color)) return [color]
  const picture = [backdrop.darkest, backdrop.brightest]
  const beneath =
    under === undefined || !isTranslucent(under)
      ? picture
      : [...picture, ...picture.map((shade) => composite(under, shade) ?? shade)]
  return beneath.map((shade) => composite(color, shade) ?? color)
}
