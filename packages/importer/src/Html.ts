/**
 * Just enough HTML reading for recipe pages: JSON-LD blocks and the page's main text. A page is
 * untrusted and can be large, so this scans with `indexOf` rather than backtracking patterns, and
 * builds nothing that is rendered anywhere: its output is quoted data for the model, or input to
 * the JSON-LD parser.
 */

/** JSON-LD blocks read from one page, at most. */
export const maxJsonLdBlocks = 50

const named: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  deg: "°",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  frac13: "⅓",
  frac23: "⅔",
  times: "×",
  middot: "·",
  bull: "•",
  shy: ""
}

/** Decodes numeric and the common named character references; unknown names are left as written. */
export const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});/giu, (whole, reference: string) => {
    if (reference.startsWith("#")) {
      const code =
        reference[1] === "x" || reference[1] === "X"
          ? Number.parseInt(reference.slice(2), 16)
          : Number(reference.slice(1))
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ""
    }
    return named[reference.toLowerCase()] ?? whole
  })

const isNameCharacter = (character: string | undefined): boolean =>
  character !== undefined && /[a-z0-9:-]/iu.test(character)

/** Where an opening tag named `name` starts, at or after `from`, in the lower-cased page. */
const openingTag = (lower: string, name: string, from: number): number => {
  for (let at = lower.indexOf(`<${name}`, from); at !== -1; at = lower.indexOf(`<${name}`, at + 1)) {
    if (!isNameCharacter(lower[at + name.length + 1])) {
      return at
    }
  }
  return -1
}

/** Where the closing tag of `name` ends (just past its `>`), at or after `from`, or the end of the page. */
const closingTagEnd = (lower: string, name: string, from: number): { readonly start: number; readonly end: number } => {
  const start = lower.indexOf(`</${name}`, from)
  if (start === -1) {
    return { start: lower.length, end: lower.length }
  }
  const close = lower.indexOf(">", start)
  return { start, end: close === -1 ? lower.length : close + 1 }
}

/** The text of every `<script type="application/ld+json">` block, in page order. */
export const jsonLdBlocks = (html: string): readonly string[] => {
  const lower = html.toLowerCase()
  const blocks: string[] = []
  for (let at = openingTag(lower, "script", 0); at !== -1 && blocks.length < maxJsonLdBlocks;) {
    const tagEnd = lower.indexOf(">", at)
    if (tagEnd === -1) {
      break
    }
    const attributes = lower.slice(at, tagEnd)
    const { start, end } = closingTagEnd(lower, "script", tagEnd + 1)
    if (/type\s*=\s*["']?application\/ld\+json/u.test(attributes)) {
      blocks.push(
        html
          .slice(tagEnd + 1, start)
          .replace(/^\s*(\/\*\s*)?<!\[CDATA\[(\s*\*\/)?/u, "")
          .replace(/(\/\*\s*)?\]\]>(\s*\*\/)?\s*$/u, "")
          .trim()
      )
    }
    at = openingTag(lower, "script", end)
  }
  return blocks
}

/** Elements whose content is never page text. */
const hidden = ["script", "style", "noscript", "template", "svg", "iframe", "head", "nav", "footer", "form", "button"]

/** Elements that end a line of text. */
const lineBreaking =
  /<\/?(p|div|br|li|ul|ol|h[1-6]|tr|td|th|table|section|article|header|blockquote|pre|dd|dt|dl|figcaption)\b[^>]*>/giu

const withoutComments = (html: string): string => {
  let out = ""
  let from = 0
  for (let at = html.indexOf("<!--", from); at !== -1; at = html.indexOf("<!--", from)) {
    out += html.slice(from, at)
    const end = html.indexOf("-->", at + 4)
    from = end === -1 ? html.length : end + 3
  }
  return out + html.slice(from)
}

const withoutElement = (html: string, name: string): string => {
  const lower = html.toLowerCase()
  let out = ""
  let from = 0
  for (let at = openingTag(lower, name, from); at !== -1; at = openingTag(lower, name, from)) {
    out += html.slice(from, at)
    const tagEnd = lower.indexOf(">", at)
    from =
      tagEnd === -1 ? html.length : lower[tagEnd - 1] === "/" ? tagEnd + 1 : closingTagEnd(lower, name, tagEnd + 1).end
  }
  return out + html.slice(from)
}

/** The content of the first `<main>`, else the first `<article>`, else the `<body>`, else the whole page. */
const mainRegion = (html: string): string => {
  const lower = html.toLowerCase()
  for (const name of ["main", "article", "body"]) {
    const at = openingTag(lower, name, 0)
    if (at !== -1) {
      const tagEnd = lower.indexOf(">", at)
      if (tagEnd !== -1) {
        const close = lower.lastIndexOf(`</${name}`)
        return html.slice(tagEnd + 1, close > tagEnd ? close : html.length)
      }
    }
  }
  return html
}

/** Text from a fragment of HTML: tags dropped, line breaks kept, entities decoded, whitespace collapsed. */
export const textOfHtml = (html: string): string =>
  decodeEntities(
    withoutComments(html)
      .replace(lineBreaking, "\n")
      .replace(/<[^<>]*>/gu, " ")
  )
    .split("\n")
    .map((line) => line.replace(/\s+/gu, " ").trim())
    .filter((line) => line !== "")
    .join("\n")

/** The readable text of a page's main content, for the model when JSON-LD is missing or incomplete. */
export const mainText = (html: string): string => {
  let page = withoutComments(html)
  for (const name of hidden) {
    page = withoutElement(page, name)
  }
  return textOfHtml(mainRegion(page))
}

/** The charset a page declares in a `<meta>` tag within its first 2 KB, in lower case. */
export const declaredCharset = (head: string): string | undefined => {
  const match = /<meta[^>]{0,200}?charset\s*=\s*["']?([\w.:-]+)/iu.exec(head.slice(0, 2048))
  return match?.[1]?.toLowerCase()
}
