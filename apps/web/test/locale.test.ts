import { Option } from "effect"
import { describe, expect, it } from "vitest"
import { browserLocale, resolveLocale } from "../src/i18n/locale.ts"

describe("locale", () => {
  it("reads Ukrainian from the browser's first language only, as the api does", () => {
    expect(browserLocale(["uk-UA", "en"])).toBe("uk")
    expect(browserLocale(["UK"])).toBe("uk")
    expect(browserLocale(["en-GB", "uk"])).toBe("en")
    expect(browserLocale(["pl"])).toBe("en")
    expect(browserLocale([])).toBe("en")
  })

  it("prefers this device's choice, then the Member's setting, then the browser", () => {
    expect(resolveLocale({ chosen: Option.some("en"), member: Option.some("uk"), browser: "uk" })).toBe("en")
    expect(resolveLocale({ chosen: Option.none(), member: Option.some("uk"), browser: "en" })).toBe("uk")
    expect(resolveLocale({ chosen: Option.none(), member: Option.none(), browser: "uk" })).toBe("uk")
  })
})
