import { CheckRow, cx, ListGroup } from "@refood/ui"
import { Option } from "effect"
import type { ReactNode } from "react"
import { useI18n } from "../i18n/I18n.tsx"
import type { Reviewed, ReviewEdit } from "./review.ts"

/** Rows to confirm: each with a tick to keep it in and its amount, calm enough to read at a glance. */
export const ReviewList = <Id extends string>({
  entries,
  onEdit,
  under
}: {
  readonly entries: readonly Reviewed<Id>[]
  readonly onEdit: (id: Id, edit: ReviewEdit) => void
  /** A control that stands where a row's hint would, under its name. */
  readonly under?: (id: Id) => ReactNode
}) => {
  const { t } = useI18n()
  return (
    <ListGroup>
      {entries.map(({ row, chosen, text, amount }) => (
        <div key={row.id} className="flex items-center gap-2 pr-4">
          <div className="min-w-0 flex-1">
            <CheckRow
              // A control under it ends the row, so it keeps no room of its own below.
              {...(under === undefined ? {} : { className: "!min-h-0 !pb-1" })}
              strike={false}
              title={row.name}
              {...Option.match(row.hint, { onNone: () => ({}), onSome: (description) => ({ description }) })}
              checked={chosen}
              onChange={(checked) => {
                onEdit(row.id, { chosen: checked })
              }}
            />
            {under === undefined ? null : <div className="pb-2 pl-13 dense:pl-11.5">{under(row.id)}</div>}
          </div>
          {row.amount._tag === "Fixed" ? (
            <span className={cx("shrink-0 text-callout", chosen ? "text-text" : "text-text-muted")}>
              {row.amount.text}
            </span>
          ) : (
            <label className="flex shrink-0 items-center gap-1.5">
              <input
                type="text"
                inputMode="decimal"
                aria-label={t.shopping.amountOf(row.name)}
                aria-invalid={chosen && Option.isNone(amount)}
                value={text}
                onChange={(event) => {
                  // Typing an amount says the row counts.
                  onEdit(row.id, { text: event.target.value, chosen: true })
                }}
                className={cx(
                  "h-11 w-18 rounded-md bg-surface-muted px-2 text-right text-body tabular-nums focus-visible:outline-2 focus-visible:outline-focus dense:h-9 dense:text-callout",
                  chosen ? "text-text" : "text-text-muted",
                  chosen && Option.isNone(amount) && "outline-2 outline-danger"
                )}
              />
              <span aria-hidden="true" className="w-7 text-callout text-text-muted">
                {t.shopping.units[row.amount.unit]}
              </span>
            </label>
          )}
        </div>
      ))}
    </ListGroup>
  )
}
