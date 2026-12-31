import { themes } from "@refood/ui"
import { describe, expect, it } from "vitest"
import indexHtml from "../index.html?raw"
import icon from "../public/icon.svg?raw"
import maskableIcon from "../public/icon-maskable.svg?raw"
import manifestText from "../public/manifest.webmanifest?raw"

// The manifest, the page and the icons are static files, so they hold colours outright; these checks
// keep them equal to the Light theme's tokens, which stay the only source of truth.
const manifest: unknown = JSON.parse(manifestText)
const field = (name: string): unknown =>
  typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, name) : undefined

describe("PWA shell", () => {
  it("installs as a standalone app that opens on a tab", () => {
    expect(field("display")).toBe("standalone")
    expect(field("start_url")).toBe("/chat")
    expect(field("scope")).toBe("/")
  })

  it("starts from the Light theme's colours", () => {
    expect(field("theme_color")).toBe(themes.light.colors.bg)
    expect(field("background_color")).toBe(themes.light.colors.bg)
    expect(indexHtml).toContain(`<meta name="theme-color" content="${themes.light.colors.bg}" />`)
    for (const svg of [icon, maskableIcon]) {
      expect(svg).toContain(`fill="${themes.light.colors.bg}"`)
      expect(svg).toContain(`stroke="${themes.light.colors.text}"`)
    }
  })

  it("lays out under the notch and home indicator", () => {
    expect(indexHtml).toContain("viewport-fit=cover")
    expect(indexHtml).toContain('rel="manifest"')
  })
})
