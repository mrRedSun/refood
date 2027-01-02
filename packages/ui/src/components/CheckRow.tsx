import { useId } from "react"
import { cx } from "../cx.ts"
import { Check, Icon } from "../icons.tsx"

export interface CheckRowProps {
  readonly title: string
  /** e.g. the amount, "500 г". */
  readonly description?: string
  /** A value set at the end of the row, in a column of figures. */
  readonly figure?: string
  readonly disabled?: boolean
  /** Off where a tick chooses the row rather than finishes it. */
  readonly strike?: boolean
  readonly checked: boolean
  readonly onChange: (checked: boolean) => void
  readonly className?: string
}

/** The round mark of a checkbox, drawn after the native `peer` input that it stands for. */
export const CheckMark = ({ checked }: { readonly checked: boolean }) => (
  <span
    aria-hidden="true"
    className={cx(
      "flex size-6 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors duration-150 dense:size-5",
      "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus",
      checked ? "border-accent bg-accent text-on-accent" : "border-border-strong text-transparent"
    )}
  >
    <Icon icon={Check} size={14} />
  </span>
)

/** A ShoppingList line the Member ticks off. A native checkbox underneath keeps keyboard and screen readers right. */
export const CheckRow = ({
  title,
  description,
  figure,
  disabled = false,
  strike = true,
  checked,
  onChange,
  className
}: CheckRowProps) => {
  const id = useId()
  return (
    <label
      htmlFor={id}
      className={cx(
        "relative flex min-h-14 w-full cursor-pointer items-center gap-3 px-4 py-2 transition-colors duration-150 hover:bg-surface-muted dense:min-h-10 dense:gap-2.5 dense:py-1.5",
        disabled && "cursor-default",
        className
      )}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked)
        }}
        className="peer sr-only"
      />
      <CheckMark checked={checked} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cx(
            "text-body transition-colors dense:text-callout",
            checked && strike ? "text-text-muted line-through" : "text-text"
          )}
        >
          {title}
        </span>
        {description === undefined ? null : <span className="text-footnote text-text-muted">{description}</span>}
      </span>
      {figure === undefined ? null : (
        <span
          className={cx(
            "shrink-0 text-right text-body tabular-nums dense:text-callout",
            checked && strike && "text-text-muted"
          )}
        >
          {figure}
        </span>
      )}
    </label>
  )
}
