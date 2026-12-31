import { Fragment, useMemo, type ReactNode } from "react"
import { cx } from "../cx.ts"
import {
  parseMarkdown,
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownListBlock,
  type MarkdownListItem,
  type MarkdownTable
} from "./markdown.ts"

const renderInlines = (nodes: readonly MarkdownInline[]): ReactNode =>
  nodes.map((node, index) => {
    switch (node._tag) {
      case "Text":
        return <Fragment key={index}>{node.text}</Fragment>
      case "Break":
        return <br key={index} />
      case "Strong":
        return (
          <strong key={index} className="font-semibold text-text">
            {renderInlines(node.children)}
          </strong>
        )
      case "Emphasis":
        return (
          <em key={index} className="italic">
            {renderInlines(node.children)}
          </em>
        )
      case "Code":
        return (
          <code key={index} className="rounded-sm bg-surface-muted px-1.5 py-0.5 font-mono text-footnote text-text">
            {node.text}
          </code>
        )
      case "Link":
        return (
          <a
            key={index}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-accent underline underline-offset-2 transition-opacity hover:opacity-80"
          >
            {renderInlines(node.label)}
          </a>
        )
    }
  })

const renderListItem = (item: MarkdownListItem, index: number, trailing: ReactNode): ReactNode => {
  const hasSublists = item.sublists.length > 0
  return (
    <li key={index} className="pl-0.5 text-body text-text">
      {renderInlines(item.children)}
      {hasSublists ? null : trailing}
      {item.sublists.map((sublist, subIndex) =>
        renderList(sublist, subIndex, true, subIndex === item.sublists.length - 1 ? trailing : undefined)
      )}
    </li>
  )
}

const renderList = (list: MarkdownListBlock, key: number, nested: boolean, trailing: ReactNode): ReactNode => {
  const items = list.items.map((item, itemIndex) =>
    renderListItem(item, itemIndex, itemIndex === list.items.length - 1 ? trailing : undefined)
  )
  switch (list._tag) {
    case "UnorderedList":
      return (
        <ul
          key={key}
          className={cx(
            "flex flex-col pl-5 marker:text-text-muted",
            nested ? "mt-1.5 gap-1 list-[circle]" : "gap-1.5 list-disc"
          )}
        >
          {items}
        </ul>
      )
    case "OrderedList":
      return (
        <ol
          key={key}
          start={list.start === 1 ? undefined : list.start}
          className={cx("flex flex-col pl-5 list-decimal marker:text-text-muted", nested ? "mt-1.5 gap-1" : "gap-1.5")}
        >
          {items}
        </ol>
      )
  }
}

const renderHeading = (
  level: 1 | 2 | 3,
  children: readonly MarkdownInline[],
  key: number,
  trailing: ReactNode
): ReactNode => {
  switch (level) {
    case 1:
      return (
        <h4 key={key} className="pt-1 text-headline font-semibold text-text first:pt-0">
          {renderInlines(children)}
          {trailing}
        </h4>
      )
    case 2:
      return (
        <h5 key={key} className="pt-1 text-body font-semibold text-text first:pt-0">
          {renderInlines(children)}
          {trailing}
        </h5>
      )
    case 3:
      return (
        <h6 key={key} className="pt-0.5 text-callout font-semibold text-text first:pt-0">
          {renderInlines(children)}
          {trailing}
        </h6>
      )
  }
}

const alignmentClass = { start: "text-left", center: "text-center", end: "text-right" } as const

/** A table scrolls sideways inside its own frame when it is wider than the message. */
const renderTable = (table: MarkdownTable, key: number, trailing: ReactNode): ReactNode => (
  <div key={key} className="max-w-full overflow-x-auto rounded-lg border border-border">
    <table className="w-full border-collapse text-callout text-text">
      <thead className="bg-surface-muted">
        <tr>
          {table.header.map((cell, column) => (
            <th
              key={column}
              scope="col"
              className={cx("px-3 py-2 font-semibold", alignmentClass[table.alignments[column] ?? "start"])}
            >
              {renderInlines(cell)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row, r) => (
          <tr key={r} className="border-t border-border align-top">
            {row.map((cell, column) => (
              <td
                key={column}
                className={cx("px-3 py-2 tabular-nums", alignmentClass[table.alignments[column] ?? "start"])}
              >
                {renderInlines(cell)}
                {r === table.rows.length - 1 && column === row.length - 1 ? trailing : null}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
    {table.rows.length === 0 ? trailing : null}
  </div>
)

const renderBlock = (block: MarkdownBlock, index: number, trailing: ReactNode): ReactNode => {
  switch (block._tag) {
    case "Table":
      return renderTable(block, index, trailing)
    case "Divider":
      return (
        <Fragment key={index}>
          <hr className="border-border" />
          {trailing}
        </Fragment>
      )
    case "Paragraph":
      return (
        <p key={index} className="text-body text-text">
          {renderInlines(block.children)}
          {trailing}
        </p>
      )
    case "Heading":
      return renderHeading(block.level, block.children, index, trailing)
    case "UnorderedList":
    case "OrderedList":
      return renderList(block, index, false, trailing)
  }
}

export interface MarkdownProps {
  readonly text: string
  /** While true, incomplete formatting at the active end of the text is handled without flashing raw markers. */
  readonly streaming?: boolean
  /** Optional inline node appended at the end of the last block (such as a streaming caret). */
  readonly trailing?: ReactNode
  readonly className?: string
}

/** Renders safe, streaming-friendly Markdown using refood's semantic tokens. */
export const Markdown = ({ text, streaming = false, trailing, className }: MarkdownProps) => {
  const blocks = useMemo(() => parseMarkdown(text, { streaming }), [text, streaming])

  if (blocks.length === 0) {
    if (trailing === undefined || trailing === null) return null
    return <div className={cx("break-words text-body text-text", className)}>{trailing}</div>
  }

  return (
    <div className={cx("flex flex-col gap-2.5 break-words text-body text-text", className)}>
      {blocks.map((block, index) => renderBlock(block, index, index === blocks.length - 1 ? trailing : undefined))}
    </div>
  )
}
