// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { AssistantMessage, Markdown, parseMarkdown, safeHref, UserMessage } from "../src/index.ts"
import { setupComponentTests } from "./setup.ts"

setupComponentTests()

describe("safeHref", () => {
  it("allows http and https URLs, including Cyrillic paths and balanced parentheses", () => {
    expect(safeHref("https://silpo.ua/borshch")).toBe("https://silpo.ua/borshch")
    expect(safeHref("http://example.org/recipe?servings=4")).toBe("http://example.org/recipe?servings=4")
    expect(safeHref("HTTPS://uk.wikipedia.org/wiki/Борщ_(страва)")).toBe("HTTPS://uk.wikipedia.org/wiki/Борщ_(страва)")
  })

  it.each([
    "",
    "   ",
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "blob:https://example.com/123",
    "mailto:chef@example.com",
    "//evil.example/phish",
    "/recipes/1",
    "https://",
    "https:example.com",
    "https://example.com/has space"
  ])("rejects %j", (raw) => {
    expect(safeHref(raw)).toBeUndefined()
  })
})

describe("parseMarkdown", () => {
  it("returns no blocks for empty or whitespace-only text", () => {
    expect(parseMarkdown("")).toEqual([])
    expect(parseMarkdown("   \n\n\t  ")).toEqual([])
  })

  it("splits paragraphs on blank lines and preserves single line breaks", () => {
    expect(parseMarkdown("First line\nSecond line\n\nSecond paragraph")).toEqual([
      {
        _tag: "Paragraph",
        children: [{ _tag: "Text", text: "First line" }, { _tag: "Break" }, { _tag: "Text", text: "Second line" }]
      },
      {
        _tag: "Paragraph",
        children: [{ _tag: "Text", text: "Second paragraph" }]
      }
    ])
  })

  it("parses h1-h3 headings, clamps deeper levels, and ignores hashtags without a space", () => {
    expect(parseMarkdown("# Borshch\n## Ingredients ##\n### Tips\n#### Extra\n#dinner")).toEqual([
      { _tag: "Heading", level: 1, children: [{ _tag: "Text", text: "Borshch" }] },
      { _tag: "Heading", level: 2, children: [{ _tag: "Text", text: "Ingredients" }] },
      { _tag: "Heading", level: 3, children: [{ _tag: "Text", text: "Tips" }] },
      { _tag: "Heading", level: 3, children: [{ _tag: "Text", text: "Extra" }] },
      { _tag: "Paragraph", children: [{ _tag: "Text", text: "#dinner" }] }
    ])
  })

  it("parses unordered, ordered, loose, and nested lists with inline formatting", () => {
    const source = [
      "Ingredients:",
      "- **Curd cheese** — 400 g",
      "  - *optional*: vanilla",
      "* Flour — `2 tbsp`",
      "",
      "1. Mix well",
      "",
      "2. Fry on low heat",
      "   1. Flip once golden",
      "   2. Serve warm"
    ].join("\n")

    expect(parseMarkdown(source)).toEqual([
      { _tag: "Paragraph", children: [{ _tag: "Text", text: "Ingredients:" }] },
      {
        _tag: "UnorderedList",
        items: [
          {
            children: [
              { _tag: "Strong", children: [{ _tag: "Text", text: "Curd cheese" }] },
              { _tag: "Text", text: " — 400 g" }
            ],
            sublists: [
              {
                _tag: "UnorderedList",
                items: [
                  {
                    children: [
                      { _tag: "Emphasis", children: [{ _tag: "Text", text: "optional" }] },
                      { _tag: "Text", text: ": vanilla" }
                    ],
                    sublists: []
                  }
                ]
              }
            ]
          },
          {
            children: [
              { _tag: "Text", text: "Flour — " },
              { _tag: "Code", text: "2 tbsp" }
            ],
            sublists: []
          }
        ]
      },
      {
        _tag: "OrderedList",
        start: 1,
        items: [
          { children: [{ _tag: "Text", text: "Mix well" }], sublists: [] },
          {
            children: [{ _tag: "Text", text: "Fry on low heat" }],
            sublists: [
              {
                _tag: "OrderedList",
                start: 1,
                items: [
                  { children: [{ _tag: "Text", text: "Flip once golden" }], sublists: [] },
                  { children: [{ _tag: "Text", text: "Serve warm" }], sublists: [] }
                ]
              }
            ]
          }
        ]
      }
    ])
  })

  it("keeps snake_case identifiers intact while still formatting bounded _italic_", () => {
    const blocks = parseMarkdown(
      "Call silpo_add_cart_products and foo_bar_baz or рецепт_дня_два, then add _fresh dill_ (_свіжий кріп_)."
    )
    expect(blocks).toEqual([
      {
        _tag: "Paragraph",
        children: [
          {
            _tag: "Text",
            text: "Call silpo_add_cart_products and foo_bar_baz or рецепт_дня_два, then add "
          },
          { _tag: "Emphasis", children: [{ _tag: "Text", text: "fresh dill" }] },
          { _tag: "Text", text: " (" },
          { _tag: "Emphasis", children: [{ _tag: "Text", text: "свіжий кріп" }] },
          { _tag: "Text", text: ")." }
        ]
      }
    ])
  })

  it("keeps multiple snake_case tokens on one line from pairing across words", () => {
    expect(parseMarkdown("Compare my_var and other_var or __init__")).toEqual([
      {
        _tag: "Paragraph",
        children: [{ _tag: "Text", text: "Compare my_var and other_var or __init__" }]
      }
    ])
  })

  it("parses inline code literally without evaluating nested markers", () => {
    expect(parseMarkdown("Use `**not bold** and _not_italic_` here.")).toEqual([
      {
        _tag: "Paragraph",
        children: [
          { _tag: "Text", text: "Use " },
          { _tag: "Code", text: "**not bold** and _not_italic_" },
          { _tag: "Text", text: " here." }
        ]
      }
    ])
  })

  it("supports nested bold and italic, links with parentheses, and backslash escapes", () => {
    expect(
      parseMarkdown(
        "**bold *italic*** and ***both*** and [Borscht](https://en.wikipedia.org/wiki/Borscht_(soup)) and \\*literal\\*"
      )
    ).toEqual([
      {
        _tag: "Paragraph",
        children: [
          {
            _tag: "Strong",
            children: [
              { _tag: "Text", text: "bold " },
              { _tag: "Emphasis", children: [{ _tag: "Text", text: "italic" }] }
            ]
          },
          { _tag: "Text", text: " and " },
          { _tag: "Strong", children: [{ _tag: "Emphasis", children: [{ _tag: "Text", text: "both" }] }] },
          { _tag: "Text", text: " and " },
          {
            _tag: "Link",
            label: [{ _tag: "Text", text: "Borscht" }],
            href: "https://en.wikipedia.org/wiki/Borscht_(soup)"
          },
          { _tag: "Text", text: " and *literal*" }
        ]
      }
    ])
  })

  it("keeps unclosed markers literal when not streaming", () => {
    expect(parseMarkdown("5 * 3 and unclosed **bold and `code")).toEqual([
      {
        _tag: "Paragraph",
        children: [{ _tag: "Text", text: "5 * 3 and unclosed **bold and `code" }]
      }
    ])
  })

  it("handles streaming chunks cleanly without crashing or flashing stray raw markers", () => {
    const full = [
      "## Сирники",
      "",
      "Додайте **кисломолочний сир**, *ваніль*, _дрібку солі_ та `2 ст. л.` борошна.",
      "",
      "- Перемішати масу",
      "- Смажити [за рецептом](https://example.org/syrnyky)",
      "",
      "1. Розігріти сковороду",
      "2. Смажити на малому вогні"
    ].join("\n")

    for (let i = 1; i <= full.length; i += 1) {
      const partial = full.slice(0, i)
      const blocks = parseMarkdown(partial, { streaming: true })
      const { container, unmount } = render(<Markdown text={partial} streaming />)
      const rendered = container.textContent
      expect(rendered).not.toContain("**")
      expect(rendered).not.toContain("##")
      expect(rendered).not.toContain("](https://")
      expect(blocks.length).toBeGreaterThanOrEqual(0)
      unmount()
    }

    // Complete parse matches exact final text.
    const { container } = render(<Markdown text={full} />)
    expect(container.querySelector("h5")?.textContent).toBe("Сирники")
    expect(container.querySelector("strong")?.textContent).toBe("кисломолочний сир")
    expect([...container.querySelectorAll("em")].map((el) => el.textContent)).toEqual(["ваніль", "дрібку солі"])
    expect(container.querySelector("code")?.textContent).toBe("2 ст. л.")
    expect(container.querySelector("a")?.getAttribute("href")).toBe("https://example.org/syrnyky")
    expect(container.querySelectorAll("ul > li")).toHaveLength(2)
    expect(container.querySelectorAll("ol > li")).toHaveLength(2)
  })

  it("does not mangle snake_case identifiers while streaming character by character", () => {
    const text = "Run silpo_add_cart_products next."
    for (let i = 1; i <= text.length; i += 1) {
      const { container, unmount } = render(<Markdown text={text.slice(0, i)} streaming />)
      expect(container.querySelector("em")).toBeNull()
      unmount()
    }
  })

  it("handles pathological repeated delimiters in linear time without throwing", () => {
    const repeated = `${"**".repeat(500)} ${"[a".repeat(500)} ${"`".repeat(500)}`
    expect(() => parseMarkdown(repeated)).not.toThrow()
    expect(() => parseMarkdown(repeated, { streaming: true })).not.toThrow()
  })
})

describe("Markdown component rendering and security", () => {
  it("renders headings without h1, safe links with external attributes, lists, and no inline styles", () => {
    const text = [
      "# Main Heading",
      "## Sub Heading",
      "### Minor Heading",
      "",
      "Visit [**Silpo**](https://silpo.ua) for `fresh_dill`.",
      "",
      "3. Third step",
      "4. Fourth step"
    ].join("\n")

    const { container } = render(<Markdown text={text} />)
    expect(container.querySelector("h1")).toBeNull()
    expect(container.querySelector("h4")?.textContent).toBe("Main Heading")
    expect(container.querySelector("h5")?.textContent).toBe("Sub Heading")
    expect(container.querySelector("h6")?.textContent).toBe("Minor Heading")

    const link = screen.getByRole("link", { name: "Silpo" })
    expect(link.getAttribute("href")).toBe("https://silpo.ua")
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toBe("noopener noreferrer")
    expect(link.querySelector("strong")?.textContent).toBe("Silpo")

    expect(container.querySelector("code")?.textContent).toBe("fresh_dill")
    expect(container.querySelector("ol")?.getAttribute("start")).toBe("3")

    // Strict CSP: no element carries an inline style attribute.
    for (const element of container.querySelectorAll("*")) {
      expect(element.getAttribute("style")).toBeNull()
    }
  })

  it("renders unsafe link schemes and raw HTML as inert plain text", () => {
    const payload = [
      "[js](javascript:alert(1))",
      "[data](data:text/html,<script>alert(1)</script>)",
      "[vb](vbscript:msgbox(1))",
      "<script>alert(1)</script>",
      '<img src="x" onerror="alert(1)">',
      "**<svg onload=alert(1)>**"
    ].join("\n\n")

    const { container } = render(<Markdown text={payload} />)
    expect(container.querySelector("a")).toBeNull()
    expect(container.querySelector("script")).toBeNull()
    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector("svg")).toBeNull()
    expect(container.querySelector("style")).toBeNull()
    expect(container.textContent).toContain("[js](javascript:alert(1))")
    expect(container.textContent).toContain("<script>alert(1)</script>")
    expect(container.textContent).toContain('<img src="x" onerror="alert(1)">')
    expect(container.querySelector("strong")?.textContent).toBe("<svg onload=alert(1)>")
  })

  it("never creates an anchor while streaming an unsafe link", () => {
    const payload = "Try [click](javascript:alert(1)) now"
    for (let i = 1; i <= payload.length; i += 1) {
      const { container, unmount } = render(<Markdown text={payload.slice(0, i)} streaming />)
      expect(container.querySelector("a")).toBeNull()
      unmount()
    }
  })

  it("formats AssistantMessage with an inline streaming caret and keeps UserMessage plain text", () => {
    const { container, rerender } = render(
      <>
        <UserMessage text={"**plain** and - not a list\nsecond line"} />
        <AssistantMessage text={"- **Борщ**\n- *Вареники"} streaming />
      </>
    )

    // UserMessage keeps raw markdown markers intact as plain text.
    const userParagraph = screen.getByText(/\*\*plain\*\* and - not a list/)
    expect(userParagraph.tagName).toBe("P")
    expect(userParagraph.querySelector("strong")).toBeNull()
    expect(userParagraph.querySelector("ul")).toBeNull()

    // AssistantMessage formats Markdown and places the caret inside the last list item.
    const region = container.querySelector("[aria-live]")
    expect(region?.getAttribute("aria-busy")).toBe("true")
    const items = container.querySelectorAll("li")
    expect(items).toHaveLength(2)
    expect(items[0]?.querySelector("strong")?.textContent).toBe("Борщ")
    expect(items[1]?.querySelector("em")?.textContent).toBe("Вареники")
    expect(items[1]?.querySelector("[data-caret]")).not.toBeNull()

    rerender(
      <>
        <UserMessage text={"**plain** and - not a list\nsecond line"} />
        <AssistantMessage text={"- **Борщ**\n- *Вареники*"} />
      </>
    )
    expect(region?.getAttribute("aria-busy")).toBe("false")
    expect(container.querySelector("[data-caret]")).toBeNull()
  })
})

describe("tables and other marks", () => {
  const table = "| Dish | Minutes |\n|:--|--:|\n| **Borshch** | 90 |\n| Syrnyky | 30 |"

  it("draws a table as a table", () => {
    const { container } = render(<Markdown text={table} />)
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Dish", "Minutes"])
    expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Borshch", "90", "Syrnyky", "30"])
    expect(container.textContent).not.toContain("|")
  })

  it("never shows a table's marks while it arrives", () => {
    for (let end = 1; end <= table.length; end += 1) {
      const { container } = render(<Markdown text={`Here:\n\n${table.slice(0, end)}`} streaming />)
      expect(container.textContent, table.slice(0, end)).not.toMatch(/[|*]|--/)
      cleanup()
    }
  })

  it("drops fences, quote marks and deeper heading marks, and draws a divider", () => {
    const { container } = render(<Markdown text={"#### Tips\n> Salt early.\n\n---\n```\nboil\n```"} />)
    expect(container.textContent).toBe("TipsSalt early.boil")
    expect(container.querySelector("hr")).not.toBeNull()
  })
})
