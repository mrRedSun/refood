import { colorTokens, cssVariable, themeNames, themes } from "@refood/ui"
import { fileURLToPath } from "node:url"
import { build } from "vite"
import { beforeAll, describe, expect, it } from "vitest"

// Builds the app as `vite build` does, in memory. The api serves it with `style-src 'self'` and
// `script-src 'self'`, so everything a page needs has to be in the files themselves.
const buildFiles = async (): Promise<ReadonlyMap<string, string>> => {
  const result = await build({
    root: fileURLToPath(new URL("..", import.meta.url)),
    logLevel: "error",
    build: { write: false }
  })
  const outputs = Array.isArray(result) ? result : "output" in result ? [result] : []
  return new Map(
    outputs
      .flatMap(({ output }) => output)
      .map((file) => [
        file.fileName,
        file.type === "chunk"
          ? file.code
          : typeof file.source === "string"
            ? file.source
            : new TextDecoder().decode(file.source)
      ])
  )
}

describe("the built web app under its Content-Security-Policy", () => {
  let files: ReadonlyMap<string, string> = new Map()
  let css = ""

  beforeAll(async () => {
    files = await buildFiles()
    css = [...files].flatMap(([name, text]) => (name.endsWith(".css") ? [text] : [])).join("\n")
  }, 60_000)

  it("defines every --rf-* variable its stylesheet uses", () => {
    const names = (pattern: RegExp) => new Set([...css.matchAll(pattern)].map((match) => match[1] ?? ""))
    const used = names(/var\(\s*(--rf-[\w-]+)/g)
    const defined = names(/(--rf-[\w-]+)\s*:/g)
    expect(used.size).toBeGreaterThan(40)
    expect([...used].filter((name) => !defined.has(name))).toEqual([])
  })

  it.each(themeNames)("ships the %s theme for data-theme on any element", (name) => {
    const rule = new RegExp(`(?:^|[},])\\[data-theme="?${name}"?\\]\\{([^}]*)\\}`).exec(css)?.[1] ?? ""
    expect(rule).toContain(`color-scheme:${themes[name].colorScheme}`)
    for (const token of colorTokens) expect(rule).toContain(`${cssVariable.color(token)}:`)
  })

  it("has no inline style or script in its page", () => {
    const html = files.get("index.html") ?? ""
    expect(html).toContain('<link rel="stylesheet"')
    expect(html).not.toMatch(/<style|\sstyle=|\son\w+=/i)
    for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) expect(tag).toContain("src=")
  })

  it("embeds no fonts or workers as data: or blob: addresses", () => {
    expect(css).not.toMatch(/url\(["']?data:(?:font|application)/i)
    for (const [name, text] of files)
      if (name.endsWith(".js")) expect(text, name).not.toMatch(/new (?:Shared)?Worker\(/)
  })
})
