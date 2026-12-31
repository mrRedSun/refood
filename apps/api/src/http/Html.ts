import type { Locale } from "@refood/domain"
import { HttpServerResponse } from "effect/http"
import type { PageText } from "./Messages.ts"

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
 * referrer to other origins (a page's address can hold an invite token), and no caching. Not
 * `no-referrer`: under it a browser sends `Origin: null` on a form post, which the origin check
 * refuses.
 */
export const pageHeaders = {
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "cache-control": "no-store",
  "referrer-policy": "same-origin"
} as const

const style = `
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; line-height: 1.5; }
  body { margin: 0; padding: 24px 16px; display: flex; justify-content: center; }
  main { width: 100%; max-width: 420px; }
  h1 { font-size: 1.5rem; line-height: 1.25; margin: 0 0 12px; overflow-wrap: anywhere; }
  p { margin: 0 0 24px; overflow-wrap: anywhere; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  button, .action { min-height: 44px; padding: 0 20px; border-radius: 12px; font: inherit; font-weight: 600; }
  button { border: none; background: CanvasText; color: Canvas; cursor: pointer; }
  .action { display: inline-flex; align-items: center; color: inherit; }
  button.action { background: none; }
  label { display: flex; gap: 8px; min-height: 44px; align-items: center; }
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

/** A document with the shared style. `body` is HTML the caller has already escaped. */
export const htmlPage = (
  locale: Locale,
  title: string,
  body: string,
  options: { readonly status?: number; readonly formTargets?: readonly string[] } = {}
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
<main>
${body}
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
