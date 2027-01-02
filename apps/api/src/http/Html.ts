import type { Locale } from "@refood/domain"
import { HttpServerResponse } from "effect/http"
import { messages, type PageText } from "./Messages.ts"

/** Escapes text for HTML element content and double-quoted attribute values. */
export const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")

/**
 * Headers for the api's own pages: no scripts, no framing, forms only back to this origin, no
 * referrer to other origins (a page's address can hold a token), and no caching. Not
 * `no-referrer`: under it a browser sends `Origin: null` on a form post, which the origin check
 * refuses.
 */
export const pageHeaders = {
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "cache-control": "no-store",
  "referrer-policy": "same-origin"
} as const

/**
 * refood's logo, drawn in the page, since the pages load nothing. It is the web app's `icon.svg`
 * (a test keeps the two equal) and says nothing to a screen reader, since the name beside it does.
 */
export const logoMark =
  '<svg viewBox="0 0 512 512" aria-hidden="true" focusable="false"><rect width="512" height="512" rx="112" fill="#16201a"/><path d="M100 236H412C412 352 284 362 256 436C228 362 100 352 100 236Z" fill="#c22f6d"/><ellipse cx="256" cy="236" rx="156" ry="48" fill="#e5487f"/><path d="M196 236C196 214 226 222 244 210C262 198 318 212 312 236C306 258 196 260 196 236Z" fill="#fffaf0"/><path d="M262 218C254 170 276 128 330 112C340 164 314 204 262 218Z" fill="#7fd0a0"/></svg>'

const style = `
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; line-height: 1.5; }
  body { margin: 0; padding: 24px 16px; display: flex; justify-content: center; }
  main { width: 100%; max-width: 420px; }
  main.wide { max-width: 680px; }
  h1 { font-size: 1.5rem; line-height: 1.25; margin: 0 0 12px; overflow-wrap: anywhere; }
  h2 { font-size: 1.125rem; line-height: 1.3; margin: 24px 0 8px; }
  p { margin: 0 0 16px; overflow-wrap: anywhere; }
  ul { margin: 0 0 16px; padding-left: 20px; }
  li { margin: 0 0 8px; overflow-wrap: anywhere; }
  a { color: inherit; }
  .topbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin: 0 0 20px; font-size: 0.9rem; }
  .brand { display: inline-flex; align-items: center; gap: 8px; font-weight: 700; text-decoration: none; }
  .brand svg { width: 28px; height: 28px; flex-shrink: 0; }
  .meta { opacity: 0.78; font-size: 0.925rem; margin: 0 0 20px; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 8px; }
  button, .action { min-height: 44px; padding: 0 20px; border-radius: 12px; font: inherit; font-weight: 600; }
  button { border: none; background: CanvasText; color: Canvas; cursor: pointer; }
  .action { display: inline-flex; align-items: center; color: inherit; }
  button.action { background: none; }
  label { display: flex; gap: 8px; min-height: 44px; align-items: center; }
  .page-footer { margin-top: 32px; padding-top: 12px; border-top: 1px solid color-mix(in srgb, currentColor 18%, transparent); display: flex; flex-wrap: wrap; gap: 16px; font-size: 0.875rem; opacity: 0.82; }
`

/** An action under a page's text: a form that posts back to the page, or a link. */
export type PageAction =
  | { readonly _tag: "Post"; readonly label: string }
  | { readonly _tag: "Link"; readonly label: string; readonly href: string }

const renderAction = (action: PageAction): string => {
  switch (action._tag) {
    case "Post":
      return `<form method="post"><button type="submit">${escapeHtml(action.label)}</button></form>`
    case "Link":
      return `<a class="action" href="${escapeHtml(action.href)}">${escapeHtml(action.label)}</a>`
  }
}

const pageFooter = (locale: Locale): string => {
  const links = messages[locale].legalLinks
  const suffix = locale === "uk" ? "?lang=uk" : ""
  return `<footer class="page-footer"><a href="/privacy${suffix}">${escapeHtml(links.privacy)}</a><a href="/terms${suffix}">${escapeHtml(links.terms)}</a></footer>`
}

/** A document with the shared style. `body` is HTML the caller has already escaped. */
export const htmlPage = (
  locale: Locale,
  title: string,
  body: string,
  options: {
    readonly status?: number
    readonly formTargets?: readonly string[]
    readonly wide?: boolean
    readonly footer?: boolean
  } = {}
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.text(
    `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · refood</title>
<style>${style}</style>
</head>
<body>
<main${options.wide === true ? ' class="wide"' : ""}>
${body}${options.footer === false ? "" : `\n${pageFooter(locale)}`}
</main>
</body>
</html>
`,
    {
      status: options.status ?? 200,
      headers: {
        ...pageHeaders,
        "content-security-policy": pageHeaders["content-security-policy"].replace(
          "form-action 'self'",
          ["form-action 'self'", ...(options.formTargets ?? [])].join(" ")
        )
      },
      contentType: "text/html; charset=utf-8"
    }
  )

/** A small page that works without JavaScript: a heading, a sentence, and its actions. */
export const page = (
  locale: Locale,
  text: PageText,
  actions: readonly PageAction[],
  status = 200
): HttpServerResponse.HttpServerResponse =>
  htmlPage(
    locale,
    text.title,
    `<h1>${escapeHtml(text.title)}</h1>
<p>${escapeHtml(text.body)}</p>
<div class="actions">${actions.map(renderAction).join("")}</div>`,
    { status }
  )
