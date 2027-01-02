import { assert, describe, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { readFileSync } from "node:fs"
import { logoMark } from "../src/http/Html.ts"
import { resolveLegalLocale } from "../src/http/Legal.ts"
import { emptyState } from "./support/Fakes.ts"
import { appOrigin, makeTestApp } from "./support/TestApp.ts"

describe("resolveLegalLocale", () => {
  it("prefers ?lang over Accept-Language and defaults to en", () => {
    assert.strictEqual(resolveLegalLocale(Option.some("uk"), Option.some("en-US")), "uk")
    assert.strictEqual(resolveLegalLocale(Option.some("en"), Option.some("uk-UA,uk;q=0.9")), "en")
    assert.strictEqual(resolveLegalLocale(Option.none(), Option.some("uk-UA,uk;q=0.9")), "uk")
    assert.strictEqual(resolveLegalLocale(Option.none(), Option.some("en-US,en;q=0.9")), "en")
    assert.strictEqual(resolveLegalLocale(Option.none(), Option.none()), "en")
    assert.strictEqual(resolveLegalLocale(Option.some("de"), Option.some("uk-UA")), "uk")
  })
})

/** What an SVG draws, without its own element and attributes. */
const drawing = (svg: string): string => svg.replace(/^<svg[^>]*>/u, "").replace(/<\/svg>\s*$/u, "")

describe("public legal pages", () => {
  it("draw the web app's logo", () => {
    const icon = readFileSync(new URL("../../web/public/icon.svg", import.meta.url), "utf8")
    assert.strictEqual(drawing(logoMark), drawing(icon))
  })

  it.effect("show the logo beside the name", () =>
    Effect.gen(function* () {
      const app = yield* makeTestApp(emptyState())
      for (const path of ["/privacy", "/terms"] as const) {
        const response = yield* app.request("GET", path, { origin: null })
        assert.include(yield* Effect.promise(() => response.text()), `<a class="brand" href="/">${logoMark}refood</a>`)
      }
    })
  )

  it.effect("serve /privacy and /terms without authentication with security headers", () =>
    Effect.gen(function* () {
      const app = yield* makeTestApp(emptyState())

      for (const path of ["/privacy", "/terms"] as const) {
        const response = yield* app.request("GET", path, { origin: null })
        assert.strictEqual(response.status, 200)
        assert.strictEqual(response.headers.get("content-type"), "text/html; charset=utf-8")
        assert.include(response.headers.get("content-security-policy") ?? "", "default-src 'none'")
        assert.include(response.headers.get("content-security-policy") ?? "", "frame-ancestors 'none'")
        assert.strictEqual(response.headers.get("x-content-type-options"), "nosniff")
        assert.strictEqual(response.headers.get("referrer-policy"), "same-origin")
        assert.strictEqual(response.headers.get("cache-control"), "no-store")
      }
    })
  )

  it.effect("serve English by default and Ukrainian via ?lang=uk or Accept-Language: uk-UA", () =>
    Effect.gen(function* () {
      const app = yield* makeTestApp(emptyState())

      const privacyDefault = yield* app.request("GET", "/privacy", { origin: null })
      const privacyEnHtml = yield* Effect.promise(() => privacyDefault.text())
      assert.include(privacyEnHtml, '<html lang="en">')
      assert.include(privacyEnHtml, "Privacy Policy")
      assert.include(privacyEnHtml, 'href="/privacy?lang=uk"')
      assert.include(privacyEnHtml, 'href="/terms?lang=en"')
      assert.include(privacyEnHtml, "no third-party tracking cookies")
      assert.include(privacyEnHtml, "7 days")
      assert.notInclude(privacyEnHtml, "mailto:")

      const privacyUkQuery = yield* app.request("GET", "/privacy?lang=uk", {
        origin: null,
        acceptLanguage: "en-US,en;q=0.9"
      })
      const privacyUkHtml = yield* Effect.promise(() => privacyUkQuery.text())
      assert.include(privacyUkHtml, '<html lang="uk">')
      assert.include(privacyUkHtml, "Політика конфіденційності")
      assert.include(privacyUkHtml, 'href="/privacy?lang=en"')
      assert.include(privacyUkHtml, 'href="/terms?lang=uk"')
      assert.include(privacyUkHtml, "7 днів")

      const termsUkHeader = yield* app.request("GET", "/terms", {
        origin: null,
        acceptLanguage: "uk-UA,uk;q=0.9"
      })
      const termsUkHtml = yield* Effect.promise(() => termsUkHeader.text())
      assert.include(termsUkHtml, '<html lang="uk">')
      assert.include(termsUkHtml, "Умови користування")
      assert.include(termsUkHtml, 'href="/privacy?lang=uk"')
      assert.include(termsUkHtml, 'href="/terms?lang=en"')
      assert.include(termsUkHtml, "не є медичною чи дієтологічною порадою")

      const termsEnQuery = yield* app.request("GET", "/terms?lang=en", {
        origin: null,
        acceptLanguage: "uk-UA,uk;q=0.9"
      })
      const termsEnHtml = yield* Effect.promise(() => termsEnQuery.text())
      assert.include(termsEnHtml, '<html lang="en">')
      assert.include(termsEnHtml, "Terms of Use")
      assert.include(termsEnHtml, 'href="/privacy?lang=en"')
      assert.include(termsEnHtml, "not medical, clinical, or dietary advice")
      assert.include(termsEnHtml, "MIT License")
    })
  )

  it.effect("HTML-escape operator name and contact email to prevent XSS", () =>
    Effect.gen(function* () {
      const app = yield* makeTestApp(emptyState(), undefined, undefined, {
        legal: {
          operatorName: '<script>alert("xss")</script> & Family',
          contactEmail: Option.some('ops+"<b>"@example.org')
        }
      })

      for (const path of ["/privacy", "/terms"] as const) {
        const response = yield* app.request("GET", path, { origin: null })
        const html = yield* Effect.promise(() => response.text())
        assert.notInclude(html, "<script>")
        assert.notInclude(html, "<b>")
        assert.include(html, "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; Family")
        assert.include(html, 'href="mailto:ops+&quot;&lt;b&gt;&quot;@example.org"')
        assert.include(html, ">ops+&quot;&lt;b&gt;&quot;@example.org</a>")
      }
    })
  )

  it.effect("advertise op_policy_uri and op_tos_uri in OAuth metadata and link from HTML pages", () =>
    Effect.gen(function* () {
      const app = yield* makeTestApp(emptyState())

      const metadata = yield* app.request("GET", "/.well-known/oauth-authorization-server", { origin: null })
      assert.strictEqual(metadata.status, 200)
      const json: unknown = yield* Effect.promise(() => metadata.json())
      assert.deepInclude(json, {
        op_policy_uri: `${appOrigin}/privacy`,
        op_tos_uri: `${appOrigin}/terms`
      })

      const inviteMissing = yield* app.request("GET", "/invite/not-a-valid-token", { origin: null })
      assert.strictEqual(inviteMissing.status, 404)
      const inviteHtml = yield* Effect.promise(() => inviteMissing.text())
      assert.include(inviteHtml, 'href="/privacy"')
      assert.include(inviteHtml, 'href="/terms"')
    })
  )
})
