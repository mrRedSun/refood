/**
 * Pure, zero-dependency Markdown parser for assistant replies.
 *
 * Parses a safe subset (paragraphs with line breaks, h1-h3 headings, nested unordered and ordered
 * lists, tables, dividers, bold, italic, inline code, and http/https links) into a typed AST. Raw HTML is never
 * interpreted; unsafe link schemes stay plain text. When `streaming` is true, incomplete markers at
 * the active end of the text are closed or omitted so raw syntax does not flash mid-token.
 */

export type MarkdownInline =
  | { readonly _tag: "Text"; readonly text: string }
  | { readonly _tag: "Break" }
  | { readonly _tag: "Strong"; readonly children: readonly MarkdownInline[] }
  | { readonly _tag: "Emphasis"; readonly children: readonly MarkdownInline[] }
  | { readonly _tag: "Code"; readonly text: string }
  | { readonly _tag: "Link"; readonly label: readonly MarkdownInline[]; readonly href: string }

export type MarkdownListBlock =
  | { readonly _tag: "UnorderedList"; readonly items: readonly MarkdownListItem[] }
  | { readonly _tag: "OrderedList"; readonly start: number; readonly items: readonly MarkdownListItem[] }

export interface MarkdownListItem {
  readonly children: readonly MarkdownInline[]
  readonly sublists: readonly MarkdownListBlock[]
}

export type TableAlignment = "start" | "center" | "end"

export type MarkdownCell = readonly MarkdownInline[]

export interface MarkdownTable {
  readonly _tag: "Table"
  /** One per column, from the delimiter row. */
  readonly alignments: readonly TableAlignment[]
  readonly header: readonly MarkdownCell[]
  /** Every row has as many cells as the header. */
  readonly rows: readonly (readonly MarkdownCell[])[]
}

export type MarkdownBlock =
  | MarkdownTable
  | { readonly _tag: "Divider" }
  | { readonly _tag: "Paragraph"; readonly children: readonly MarkdownInline[] }
  | { readonly _tag: "Heading"; readonly level: 1 | 2 | 3; readonly children: readonly MarkdownInline[] }
  | MarkdownListBlock

export interface ParseMarkdownOptions {
  readonly streaming?: boolean
}

const maxInlineDepth = 8
const maxListDepth = 6

const blankLine = /^[ \t]*$/
const headingLine = /^[ \t]{0,3}(#{1,6})[ \t]+(.+)$/
const dividerLine = /^[ \t]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/
/** A code fence, whose marks are dropped and whose lines are read as text. */
const fenceLine = /^[ \t]{0,3}(?:```|~~~)/
const quoteMarks = /^[ \t]{0,3}(?:>[ \t]?)+/
const delimiterCell = /^:?-+:?$/
const trailingHashes = /[ \t]+#+[ \t]*$/
const unorderedItem = /^([ \t]*)[-*][ \t]+(.*)$/
const orderedItem = /^([ \t]*)(\d+)\.[ \t]+(.*)$/
const streamingIncompleteBlockTail = /^[ \t]*(?:#{1,6}|[-*]|\d+\.)[ \t]*$/
const wordCharacter = /[\p{L}\p{N}]/u
const whitespaceCharacter = /\s/
const httpScheme = /^https?:\/\//i
const escapableCharacters = new Set(["\\", "*", "_", "`", "[", "]", "(", ")", "#", "-", "|"])

const hasControlOrWhitespace = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x20 || code === 0x7f) return true
  }
  return whitespaceCharacter.test(value)
}

/** Allows only absolute `http:` and `https:` URLs with no whitespace or control characters. */
export const safeHref = (raw: string): string | undefined => {
  const trimmed = raw.trim()
  if (trimmed.length === 0 || hasControlOrWhitespace(trimmed) || !httpScheme.test(trimmed)) return undefined
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined
    if (parsed.hostname.length === 0) return undefined
    return trimmed
  } catch {
    return undefined
  }
}

const isBlank = (line: string): boolean => blankLine.test(line)
const isWord = (char: string | undefined): boolean => char !== undefined && wordCharacter.test(char)
const isSpace = (char: string | undefined): boolean => char !== undefined && whitespaceCharacter.test(char)

const indentWidth = (prefix: string): number => {
  let width = 0
  for (const char of prefix) width += char === "\t" ? 2 : 1
  return width
}

const lineIndent = (line: string): number => {
  let width = 0
  for (const char of line) {
    if (char === " ") width += 1
    else if (char === "\t") width += 2
    else break
  }
  return width
}

interface ListMarkerMatch {
  readonly kind: "unordered" | "ordered"
  readonly indent: number
  readonly start: number
  readonly content: string
}

const matchListMarker = (line: string): ListMarkerMatch | undefined => {
  const unordered = unorderedItem.exec(line)
  if (unordered !== null) {
    return {
      kind: "unordered",
      indent: indentWidth(unordered[1] ?? ""),
      start: 1,
      content: unordered[2] ?? ""
    }
  }
  const ordered = orderedItem.exec(line)
  if (ordered !== null) {
    const parsed = Number.parseInt(ordered[2] ?? "1", 10)
    return {
      kind: "ordered",
      indent: indentWidth(ordered[1] ?? ""),
      start: Number.isFinite(parsed) && parsed > 0 ? parsed : 1,
      content: ordered[3] ?? ""
    }
  }
  return undefined
}

interface HeadingMatch {
  readonly level: 1 | 2 | 3
  readonly content: string
}

const matchHeading = (line: string): HeadingMatch | undefined => {
  const match = headingLine.exec(line)
  if (match === null) return undefined
  const hashes = match[1] ?? "#"
  const raw = (match[2] ?? "").replace(trailingHashes, "")
  if (raw.trim().length === 0) return undefined
  // Deeper headings read as the third level.
  const level: 1 | 2 | 3 = hashes.length === 1 ? 1 : hashes.length === 2 ? 2 : 3
  return { level, content: raw }
}

const hasNewline = (text: string, from: number): boolean => text.includes("\n", from)

const findClosingBracket = (text: string, start: number): number => {
  let depth = 0
  let i = start
  while (i < text.length) {
    const char = text[i]
    if (char === "\n") return -1
    if (char === "\\" && i + 1 < text.length) {
      i += 2
      continue
    }
    if (char === "`") {
      const end = text.indexOf("`", i + 1)
      if (end !== -1 && !text.slice(i + 1, end).includes("\n")) {
        i = end + 1
        continue
      }
    }
    if (char === "[") depth += 1
    else if (char === "]") {
      if (depth === 0) return i
      depth -= 1
    }
    i += 1
  }
  return -1
}

const findClosingParen = (text: string, start: number): number => {
  let depth = 0
  let i = start
  while (i < text.length) {
    const char = text[i]
    if (char === "\n") return -1
    if (char === "\\" && i + 1 < text.length) {
      i += 2
      continue
    }
    if (char === "(") depth += 1
    else if (char === ")") {
      if (depth === 0) return i
      depth -= 1
    }
    i += 1
  }
  return -1
}

const findClosingCode = (text: string, start: number): number => {
  let i = start
  while (i < text.length) {
    const char = text[i]
    if (char === "\n") return -1
    if (char === "`") return i
    i += 1
  }
  return -1
}

const findClosingTripleStar = (text: string, start: number): number => {
  let i = start
  while (i < text.length) {
    const char = text[i]
    if (char === "\\" && i + 1 < text.length) {
      i += 2
      continue
    }
    if (char === "`") {
      const end = findClosingCode(text, i + 1)
      if (end !== -1) {
        i = end + 1
        continue
      }
    }
    if (char === "*" && text[i + 1] === "*" && text[i + 2] === "*" && !isSpace(text[i - 1])) {
      return i
    }
    i += 1
  }
  return -1
}

const findClosingDoubleStar = (text: string, start: number): number => {
  let i = start
  while (i < text.length) {
    const char = text[i]
    if (char === "\\" && i + 1 < text.length) {
      i += 2
      continue
    }
    if (char === "`") {
      const end = findClosingCode(text, i + 1)
      if (end !== -1) {
        i = end + 1
        continue
      }
    }
    if (char === "*" && text[i + 1] === "*") {
      let runEnd = i
      while (text[runEnd] === "*") runEnd += 1
      const runLength = runEnd - i
      if (i > start && !isSpace(text[i - 1])) {
        if (runLength === 2) return i
        if (runLength === 3) {
          // In `**bold *italic***`, keep the first `*` inside so `*italic*` closes cleanly.
          return text.slice(start, i).includes("*") ? i + 1 : i
        }
      }
      i = runEnd
      continue
    }
    i += 1
  }
  return -1
}

const findClosingSingleStar = (text: string, start: number): number => {
  let i = start
  while (i < text.length) {
    const char = text[i]
    if (char === "\\" && i + 1 < text.length) {
      i += 2
      continue
    }
    if (char === "`") {
      const end = findClosingCode(text, i + 1)
      if (end !== -1) {
        i = end + 1
        continue
      }
    }
    if (char === "*") {
      if (text[i + 1] === "*") {
        const boldClose = findClosingDoubleStar(text, i + 2)
        if (boldClose !== -1) {
          i = boldClose + 2
          continue
        }
        // Skip unmatched double-star run without mistaking it for a single closer.
        while (text[i] === "*") i += 1
        continue
      }
      if (i > start && !isSpace(text[i - 1])) return i
    }
    i += 1
  }
  return -1
}

const findClosingUnderscore = (text: string, start: number): number => {
  let i = start
  while (i < text.length) {
    const char = text[i]
    if (char === "\\" && i + 1 < text.length) {
      i += 2
      continue
    }
    if (char === "`") {
      const end = findClosingCode(text, i + 1)
      if (end !== -1) {
        i = end + 1
        continue
      }
    }
    if (char === "_") {
      if (text[i + 1] === "_") {
        while (text[i] === "_") i += 1
        continue
      }
      if (i > start && !isSpace(text[i - 1]) && !isWord(text[i + 1])) return i
    }
    i += 1
  }
  return -1
}

interface InlineScanState {
  readonly streaming: boolean
  readonly allowLinks: boolean
  readonly depth: number
}

const parseInlines = (text: string, state: InlineScanState): readonly MarkdownInline[] => {
  const nodes: MarkdownInline[] = []
  const appendText = (chunk: string): void => {
    if (chunk.length === 0) return
    const last = nodes.at(-1)
    if (last?._tag === "Text") {
      nodes[nodes.length - 1] = { _tag: "Text", text: last.text + chunk }
    } else {
      nodes.push({ _tag: "Text", text: chunk })
    }
  }
  let noTripleStar = false
  let noDoubleStar = false
  let noSingleStar = false
  let noUnderscore = false
  let noCode = false
  let i = 0

  while (i < text.length) {
    const char = text[i]

    if (char === "\n") {
      nodes.push({ _tag: "Break" })
      i += 1
      continue
    }

    if (char === "\\") {
      const next = text[i + 1]
      if (next !== undefined && escapableCharacters.has(next)) {
        appendText(next)
        i += 2
        continue
      }
      appendText("\\")
      i += 1
      continue
    }

    if (char === "`") {
      const close = noCode ? -1 : findClosingCode(text, i + 1)
      if (close !== -1) {
        const content = text.slice(i + 1, close)
        if (content.length > 0) {
          nodes.push({ _tag: "Code", text: content })
          i = close + 1
          continue
        }
      } else {
        if (!hasNewline(text, i + 1)) noCode = true
        if (state.streaming && !hasNewline(text, i + 1)) {
          const tail = text.slice(i + 1)
          if (tail.length > 0) nodes.push({ _tag: "Code", text: tail })
          break
        }
      }
      appendText("`")
      i += 1
      continue
    }

    if (char === "[" && state.allowLinks && state.depth < maxInlineDepth) {
      const closeBracket = findClosingBracket(text, i + 1)
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        const closeParen = findClosingParen(text, closeBracket + 2)
        const rawLabel = text.slice(i + 1, closeBracket)
        if (closeParen !== -1) {
          const rawUrl = text.slice(closeBracket + 2, closeParen)
          const href = safeHref(rawUrl)
          if (href !== undefined && rawLabel.trim().length > 0) {
            const label = parseInlines(rawLabel, {
              streaming: false,
              allowLinks: false,
              depth: state.depth + 1
            })
            nodes.push({ _tag: "Link", label, href })
          } else {
            // Unsafe scheme or empty label: keep inert plain text with no anchor element.
            appendText(text.slice(i, closeParen + 1))
          }
          i = closeParen + 1
          continue
        }
        if (state.streaming && !hasNewline(text, closeBracket + 2)) {
          if (rawLabel.trim().length > 0) {
            const label = parseInlines(rawLabel, {
              streaming: false,
              allowLinks: false,
              depth: state.depth + 1
            })
            for (const node of label) nodes.push(node)
          }
          break
        }
      }
      appendText("[")
      i += 1
      continue
    }

    if (char === "*" && state.depth < maxInlineDepth) {
      let runEnd = i
      while (text[runEnd] === "*") runEnd += 1
      const runLength = runEnd - i

      // Bare trailing `*`, `**`, or `***` at the very end of a streaming line: wait for the next token.
      if (state.streaming && runEnd === text.length && runLength <= 3) {
        break
      }

      if (runLength === 3 && !isSpace(text[i + 3])) {
        const close = noTripleStar ? -1 : findClosingTripleStar(text, i + 3)
        if (close !== -1) {
          const inner = parseInlines(text.slice(i + 3, close), {
            streaming: false,
            allowLinks: state.allowLinks,
            depth: state.depth + 1
          })
          nodes.push({ _tag: "Strong", children: [{ _tag: "Emphasis", children: inner }] })
          i = close + 3
          continue
        }
        noTripleStar = true
        if (state.streaming && !hasNewline(text, i + 3)) {
          let tail = text.slice(i + 3)
          if (tail.endsWith("**") && !tail.endsWith("\\**")) tail = tail.slice(0, -2)
          else if (tail.endsWith("*") && !tail.endsWith("\\*")) tail = tail.slice(0, -1)
          if (tail.length > 0) {
            const inner = parseInlines(tail, {
              streaming: true,
              allowLinks: state.allowLinks,
              depth: state.depth + 1
            })
            nodes.push({ _tag: "Strong", children: [{ _tag: "Emphasis", children: inner }] })
          }
          break
        }
      }

      if (runLength === 2 && !isSpace(text[i + 2])) {
        const close = noDoubleStar ? -1 : findClosingDoubleStar(text, i + 2)
        if (close !== -1) {
          const inner = parseInlines(text.slice(i + 2, close), {
            streaming: false,
            allowLinks: state.allowLinks,
            depth: state.depth + 1
          })
          nodes.push({ _tag: "Strong", children: inner })
          i = close + 2
          continue
        }
        noDoubleStar = true
        if (state.streaming && !hasNewline(text, i + 2)) {
          let tail = text.slice(i + 2)
          if (tail.endsWith("*") && !tail.endsWith("\\*")) tail = tail.slice(0, -1)
          if (tail.length > 0) {
            const inner = parseInlines(tail, {
              streaming: true,
              allowLinks: state.allowLinks,
              depth: state.depth + 1
            })
            nodes.push({ _tag: "Strong", children: inner })
          }
          break
        }
      }

      if (runLength === 1 && !isSpace(text[i + 1])) {
        const close = noSingleStar ? -1 : findClosingSingleStar(text, i + 1)
        if (close !== -1) {
          const inner = parseInlines(text.slice(i + 1, close), {
            streaming: false,
            allowLinks: state.allowLinks,
            depth: state.depth + 1
          })
          nodes.push({ _tag: "Emphasis", children: inner })
          i = close + 1
          continue
        }
        noSingleStar = true
        if (state.streaming && !hasNewline(text, i + 1)) {
          const tail = text.slice(i + 1)
          if (tail.length > 0) {
            const inner = parseInlines(tail, {
              streaming: true,
              allowLinks: state.allowLinks,
              depth: state.depth + 1
            })
            nodes.push({ _tag: "Emphasis", children: inner })
          }
          break
        }
      }

      appendText(text.slice(i, runEnd))
      i = runEnd
      continue
    }

    if (char === "_" && state.depth < maxInlineDepth) {
      const prev = i > 0 ? text[i - 1] : undefined
      let runEnd = i
      while (text[runEnd] === "_") runEnd += 1
      const runLength = runEnd - i

      // Intraword underscores (e.g. `silpo_add_cart_products`) and multi-underscores stay literal.
      if (runLength === 1 && !isWord(prev)) {
        if (state.streaming && runEnd === text.length) {
          break
        }
        if (!isSpace(text[i + 1])) {
          const close = noUnderscore ? -1 : findClosingUnderscore(text, i + 1)
          if (close !== -1) {
            const inner = parseInlines(text.slice(i + 1, close), {
              streaming: false,
              allowLinks: state.allowLinks,
              depth: state.depth + 1
            })
            nodes.push({ _tag: "Emphasis", children: inner })
            i = close + 1
            continue
          }
          noUnderscore = true
          if (state.streaming && !hasNewline(text, i + 1)) {
            const tail = text.slice(i + 1)
            if (tail.length > 0) {
              const inner = parseInlines(tail, {
                streaming: true,
                allowLinks: state.allowLinks,
                depth: state.depth + 1
              })
              nodes.push({ _tag: "Emphasis", children: inner })
            }
            break
          }
        }
      }

      appendText(text.slice(i, runEnd))
      i = runEnd
      continue
    }

    appendText(char ?? "")
    i += 1
  }

  return nodes
}

interface RawListItem {
  readonly lines: string[]
  readonly sublists: RawListBlock[]
}

interface RawListBlock {
  readonly kind: "unordered" | "ordered"
  readonly start: number
  readonly items: RawListItem[]
}

/** The cells of a table line: split at unescaped pipes, without the outer ones. */
const tableCells = (line: string): readonly string[] => {
  const cells: string[] = []
  let cell = ""
  const trimmed = line.trim()
  for (let i = 0; i < trimmed.length; i += 1) {
    const char = trimmed[i] ?? ""
    if (char === "\\" && trimmed[i + 1] === "|") {
      cell += "|"
      i += 1
    } else if (char === "|") {
      cells.push(cell.trim())
      cell = ""
    } else {
      cell += char
    }
  }
  cells.push(cell.trim())
  if (trimmed.startsWith("|")) cells.shift()
  if (trimmed.endsWith("|") && cells.at(-1) === "") cells.pop()
  return cells
}

/** The column alignments, when `line` is the row under a table's header. */
const delimiterRow = (line: string): readonly TableAlignment[] | undefined => {
  if (!line.includes("|")) return undefined
  const cells = tableCells(line)
  if (cells.length === 0 || !cells.every((cell) => delimiterCell.test(cell))) return undefined
  return cells.map((cell) => (!cell.endsWith(":") ? "start" : cell.startsWith(":") ? "center" : "end"))
}

interface RawTable {
  readonly _tag: "Table"
  readonly alignments: readonly TableAlignment[]
  readonly header: readonly string[]
  readonly rows: readonly (readonly string[])[]
}

/** The table starting at `index`: a header line with pipes over its delimiter row, then its rows. */
const parseRawTable = (
  lines: readonly string[],
  index: number
): { readonly table: RawTable; readonly nextIndex: number } | undefined => {
  const header = lines[index] ?? ""
  const alignments = delimiterRow(lines[index + 1] ?? "")
  if (!header.includes("|") || alignments === undefined) return undefined
  const names = tableCells(header)
  if (names.length !== alignments.length) return undefined
  const rows: (readonly string[])[] = []
  let next = index + 2
  while (next < lines.length && !isBlank(lines[next] ?? "") && (lines[next] ?? "").includes("|")) {
    const cells = tableCells(lines[next] ?? "")
    rows.push(names.map((_, column) => cells[column] ?? ""))
    next += 1
  }
  return { table: { _tag: "Table", alignments, header: names, rows }, nextIndex: next }
}

/**
 * Whether the lines from `index` to the end can still become a table. Until the delimiter row has
 * arrived they are only pipes and dashes, so a streaming reply holds them back.
 */
const isArrivingTable = (lines: readonly string[], index: number): boolean =>
  (lines[index] ?? "").trimStart().startsWith("|") &&
  lines.length - index <= 2 &&
  (lines.length - index === 1 || /^[ \t|:-]*$/.test(lines[index + 1] ?? ""))

type RawBlock =
  | RawTable
  | { readonly _tag: "Divider" }
  | { readonly _tag: "Paragraph"; readonly lines: readonly string[] }
  | { readonly _tag: "Heading"; readonly level: 1 | 2 | 3; readonly content: string }
  | { readonly _tag: "List"; readonly list: RawListBlock }

const isStreamingIncompleteTail = (lines: readonly string[], index: number, streaming: boolean): boolean =>
  streaming && index === lines.length - 1 && streamingIncompleteBlockTail.test(lines[index] ?? "")

const parseRawList = (
  lines: readonly string[],
  startIndex: number,
  expectedKind: "unordered" | "ordered",
  baseIndent: number,
  streaming: boolean,
  depth: number
): { readonly list: RawListBlock; readonly nextIndex: number } => {
  const items: RawListItem[] = []
  let startNumber = 1
  let index = startIndex

  while (index < lines.length) {
    const line = lines[index] ?? ""

    if (isBlank(line)) {
      let next = index + 1
      while (next < lines.length && isBlank(lines[next] ?? "")) next += 1
      if (next >= lines.length) {
        index = next
        break
      }
      if (isStreamingIncompleteTail(lines, next, streaming)) {
        index = next + 1
        break
      }
      const nextMarker = matchListMarker(lines[next] ?? "")
      if (nextMarker === undefined) break
      if (nextMarker.indent < baseIndent) break
      if (nextMarker.indent === baseIndent && nextMarker.kind !== expectedKind) break
      if (nextMarker.indent > baseIndent && items.length === 0) break
      index = next
      continue
    }

    if (isStreamingIncompleteTail(lines, index, streaming)) {
      index += 1
      break
    }

    const marker = matchListMarker(line)
    if (marker !== undefined) {
      if (marker.indent < baseIndent) break
      if (marker.indent > baseIndent && items.length > 0 && depth < maxListDepth) {
        const nested = parseRawList(lines, index, marker.kind, marker.indent, streaming, depth + 1)
        const current = items.at(-1)
        if (current !== undefined && nested.list.items.length > 0) {
          current.sublists.push(nested.list)
        }
        index = nested.nextIndex
        continue
      }
      if (marker.indent === baseIndent && marker.kind !== expectedKind) break
      if (items.length === 0 && marker.kind === "ordered") startNumber = marker.start
      items.push({ lines: [marker.content], sublists: [] })
      index += 1
      continue
    }

    if (matchHeading(line) !== undefined) break

    const current = items.at(-1)
    if (current !== undefined && (lineIndent(line) > baseIndent || !isBlank(lines[index - 1] ?? ""))) {
      current.lines.push(line.trimStart())
      index += 1
      continue
    }

    break
  }

  return { list: { kind: expectedKind, start: startNumber, items }, nextIndex: index }
}

const finalizeList = (raw: RawListBlock, streamingTail: boolean): MarkdownListBlock => {
  const items: MarkdownListItem[] = []
  for (let i = 0; i < raw.items.length; i += 1) {
    const item = raw.items[i]
    if (item === undefined) continue
    const isLast = i === raw.items.length - 1
    const hasSublists = item.sublists.length > 0
    const children = parseInlines(item.lines.join("\n"), {
      streaming: streamingTail && isLast && !hasSublists,
      allowLinks: true,
      depth: 0
    })
    const sublists = item.sublists
      .map((sub, subIndex) => finalizeList(sub, streamingTail && isLast && subIndex === item.sublists.length - 1))
      .filter((sub) => sub.items.length > 0)
    // Avoid flashing an empty bullet if a streaming item holds only a bare opening marker like `- **`.
    if (streamingTail && isLast && children.length === 0 && sublists.length === 0) continue
    items.push({ children, sublists })
  }
  return raw.kind === "ordered" ? { _tag: "OrderedList", start: raw.start, items } : { _tag: "UnorderedList", items }
}

/** Parses Markdown text into a safe block/inline AST. */
export const parseMarkdown = (source: string, options: ParseMarkdownOptions = {}): readonly MarkdownBlock[] => {
  if (source.length === 0) return []
  const streaming = options.streaming ?? false
  const lines = source
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => !fenceLine.test(line) && !(streaming && /^[ \t]{0,3}(?:`{1,2}|~{1,2})$/.test(line)))
    .map((line) => line.replace(quoteMarks, ""))
  const endsWithBlankLine = isBlank(lines.at(-1) ?? "")

  const rawBlocks: RawBlock[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index] ?? ""

    if (isBlank(line)) {
      index += 1
      continue
    }

    if (isStreamingIncompleteTail(lines, index, streaming)) {
      index += 1
      continue
    }

    if (dividerLine.test(line)) {
      rawBlocks.push({ _tag: "Divider" })
      index += 1
      continue
    }

    const table = parseRawTable(lines, index)
    if (table !== undefined) {
      rawBlocks.push(table.table)
      index = table.nextIndex
      continue
    }
    if (streaming && isArrivingTable(lines, index)) break

    const heading = matchHeading(line)
    if (heading !== undefined) {
      rawBlocks.push({ _tag: "Heading", level: heading.level, content: heading.content })
      index += 1
      continue
    }

    const marker = matchListMarker(line)
    if (marker !== undefined) {
      const parsed = parseRawList(lines, index, marker.kind, marker.indent, streaming, 0)
      if (parsed.list.items.length > 0) rawBlocks.push({ _tag: "List", list: parsed.list })
      index = parsed.nextIndex
      continue
    }

    const paragraphLines: string[] = [line]
    index += 1
    while (index < lines.length) {
      const nextLine = lines[index] ?? ""
      if (isBlank(nextLine)) break
      if (isStreamingIncompleteTail(lines, index, streaming)) {
        index += 1
        break
      }
      if (matchHeading(nextLine) !== undefined || matchListMarker(nextLine) !== undefined) break
      if (dividerLine.test(nextLine) || parseRawTable(lines, index) !== undefined) break
      if (streaming && isArrivingTable(lines, index)) break
      paragraphLines.push(nextLine)
      index += 1
    }
    rawBlocks.push({ _tag: "Paragraph", lines: paragraphLines })
  }

  const blocks: MarkdownBlock[] = []
  for (let i = 0; i < rawBlocks.length; i += 1) {
    const raw = rawBlocks[i]
    if (raw === undefined) continue
    const isActiveStreamingTail = streaming && !endsWithBlankLine && i === rawBlocks.length - 1
    switch (raw._tag) {
      case "Divider":
        blocks.push({ _tag: "Divider" })
        break
      case "Table": {
        // Only the last row can still be arriving, and it may hold fewer cells than it will.
        const cell = (text: string, arriving: boolean) =>
          parseInlines(text, { streaming: arriving, allowLinks: true, depth: 0 })
        const lastRow = raw.rows.length - 1
        blocks.push({
          _tag: "Table",
          alignments: raw.alignments,
          header: raw.header.map((text) => cell(text, false)),
          rows: raw.rows.map((row, r) => row.map((text) => cell(text, isActiveStreamingTail && r === lastRow)))
        })
        break
      }
      case "Heading": {
        const children = parseInlines(raw.content, {
          streaming: isActiveStreamingTail,
          allowLinks: true,
          depth: 0
        })
        if (children.length > 0) blocks.push({ _tag: "Heading", level: raw.level, children })
        break
      }
      case "Paragraph": {
        const children = parseInlines(raw.lines.join("\n"), {
          streaming: isActiveStreamingTail,
          allowLinks: true,
          depth: 0
        })
        if (children.length > 0) blocks.push({ _tag: "Paragraph", children })
        break
      }
      case "List": {
        const list = finalizeList(raw.list, isActiveStreamingTail)
        if (list.items.length > 0) blocks.push(list)
        break
      }
    }
  }

  return blocks
}
