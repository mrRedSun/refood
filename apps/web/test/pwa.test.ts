import { badgeSvg, logoShapes, logoSvg, themes } from "@refood/ui"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import indexHtml from "../index.html?raw"
import icon from "../public/icon.svg?raw"
import badge from "../public/badge.svg?raw"
import maskableIcon from "../public/icon-maskable.svg?raw"
import manifestText from "../public/manifest.webmanifest?raw"

// The manifest, the page and the icons are static files, so they hold colours outright; these checks
// keep them equal to the themes' tokens, which stay the only source of truth.
const manifest: unknown = JSON.parse(manifestText)
const field = (name: string): unknown =>
  typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, name) : undefined

const Icon = Schema.Struct({ src: Schema.String, sizes: Schema.String, type: Schema.String, purpose: Schema.String })

describe("PWA shell", () => {
  it("installs as a standalone app that opens on a tab", () => {
    expect(field("display")).toBe("standalone")
    expect(field("start_url")).toBe("/chat")
    expect(field("scope")).toBe("/")
  })

  // One fixed `theme_color` would paint Android's navigation bar with it in dark mode too.
  it("fixes no theme colour in the manifest", () => {
    expect(field("theme_color")).toBeUndefined()
  })

  it("gives the page the system's light or dark colour before any script runs", () => {
    for (const name of ["light", "dark"] as const) {
      expect(indexHtml).toContain(
        `<meta name="theme-color" media="(prefers-color-scheme: ${name})" content="${themes[name].colors.bg}" />`
      )
    }
    expect(indexHtml.match(/name="theme-color"/gu)).toHaveLength(2)
  })

  it("starts from the Light theme's colours", () => {
    expect(field("background_color")).toBe(themes.light.colors.bg)
  })

  it("lays out under the notch and home indicator", () => {
    expect(indexHtml).toContain("viewport-fit=cover")
    expect(indexHtml).toContain('rel="manifest"')
  })
})

const pngs: Readonly<Record<string, string>> = import.meta.glob("../public/*.png", {
  query: "?inline",
  import: "default",
  eager: true
})

/** The width and height a PNG's header states. */
const sizeOf = (name: string): string => {
  const data = atob(pngs[`../public${name}`]?.split(",")[1] ?? "")
  const number = (at: number) => [0, 1, 2, 3].reduce((sum, index) => sum * 256 + data.charCodeAt(at + index), 0)
  return `${String(number(16))}x${String(number(20))}`
}

describe("the logo", () => {
  it("is what the icon files draw, rounded, full and in one colour", () => {
    expect(icon).toBe(logoSvg("rounded"))
    expect(maskableIcon).toBe(logoSvg("full"))
    expect(badge).toBe(badgeSvg())
  })

  // A launcher may cut a maskable icon to a circle as wide as 80% of it. A curve stays inside its own
  // points, so points inside that circle keep the whole mark.
  it("keeps the mark inside the circle a maskable icon is cut to", () => {
    const { soup, ...paths } = logoShapes
    const points = [
      ...Object.values(paths).flatMap((path) =>
        [...path.matchAll(/(-?\d+(?:\.\d+)?)[ ,](-?\d+(?:\.\d+)?)/gu)].map(([, x, y]) => [Number(x), Number(y)])
      ),
      [soup.cx - soup.rx, soup.cy],
      [soup.cx + soup.rx, soup.cy],
      [soup.cx, soup.cy - soup.ry],
      [soup.cx, soup.cy + soup.ry]
    ]
    expect(points.length).toBeGreaterThan(20)
    for (const [x = 0, y = 0] of points) expect(Math.hypot(x - 256, y - 256)).toBeLessThanOrEqual(0.4 * 512)
  })
})

describe("home screen icons", () => {
  const icons = (): readonly unknown[] => {
    const listed = field("icons")
    return Array.isArray(listed) ? listed : []
  }

  it("has PNGs of 192 and 512, plain and maskable, each of the size it says", () => {
    const listed = icons().flatMap((entry) => {
      const icon = Schema.decodeUnknownSync(Icon)(entry)
      return icon.type === "image/png" ? [icon] : []
    })
    expect(listed.map((icon) => `${icon.purpose} ${icon.sizes}`).toSorted()).toEqual([
      "any 192x192",
      "any 512x512",
      "maskable 192x192",
      "maskable 512x512"
    ])
    for (const icon of listed) expect(sizeOf(icon.src)).toBe(icon.sizes)
  })

  it("has a 96 PNG of the badge for notifications", () => {
    expect(sizeOf("/badge-96.png")).toBe("96x96")
  })

  it("has a 180 PNG for iOS", () => {
    expect(indexHtml).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />')
    expect(sizeOf("/apple-touch-icon.png")).toBe("180x180")
  })
})
