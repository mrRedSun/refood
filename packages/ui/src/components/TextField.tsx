import { useId, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react"
import { cx } from "../cx.ts"
import { Icon, type IconGlyph } from "../icons.tsx"

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "id"> {
  readonly label: string
  /** Show the label to sighted users too; a search field may keep it for assistive technology only. */
  readonly labelVisible?: boolean
  readonly value: string
  readonly onValueChange: (value: string) => void
  readonly hint?: string
  readonly error?: string
  readonly leadingIcon?: IconGlyph
}

/** A single-line text input with its label, hint and error tied to it. */
export const TextField = ({
  label,
  labelVisible = true,
  value,
  onValueChange,
  hint,
  error,
  leadingIcon,
  className,
  ...rest
}: TextFieldProps) => {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint === undefined ? undefined : hintId, error === undefined ? undefined : errorId]
    .filter((part) => part !== undefined)
    .join(" ")
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className={labelVisible ? "text-footnote font-medium text-text-muted" : "sr-only"}>
        {label}
      </label>
      <div className="relative">
        {leadingIcon === undefined ? null : (
          <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-text-muted">
            <Icon icon={leadingIcon} size={18} />
          </span>
        )}
        <input
          id={id}
          value={value}
          onChange={(event) => {
            onValueChange(event.target.value)
          }}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy.length > 0 ? describedBy : undefined}
          className={cx(
            "h-12 w-full rounded-tall border border-border-strong bg-surface px-4 text-body text-text placeholder:text-text-muted dense:h-9 dense:rounded-control dense:px-3 dense:text-callout",
            "outline-none ring-0 transition-shadow focus-visible:shadow-[0_0_0_2px_var(--rf-color-focus)]",
            leadingIcon !== undefined && "pl-10 dense:pl-10",
            error !== undefined && "shadow-[0_0_0_1.5px_var(--rf-color-danger)]"
          )}
          {...rest}
        />
      </div>
      {hint === undefined ? null : (
        <p id={hintId} className="text-footnote text-text-muted">
          {hint}
        </p>
      )}
      {error === undefined ? null : (
        <p id={errorId} className="text-footnote text-danger">
          {error}
        </p>
      )}
    </div>
  )
}

export interface TextAreaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "onChange" | "value" | "id"> {
  readonly label: string
  readonly value: string
  readonly onValueChange: (value: string) => void
}

/** A paragraph of text with its label, as tall as its words up to a few screens' lines. */
export const TextArea = ({ label, value, onValueChange, className, rows = 3, ...rest }: TextAreaProps) => {
  const id = useId()
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-footnote font-medium text-text-muted">
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        rows={rows}
        onChange={(event) => {
          onValueChange(event.target.value)
        }}
        className="field-sizing-content max-h-60 w-full resize-y rounded-tall border border-border-strong bg-surface px-4 py-2.5 text-body text-text ring-0 outline-none transition-shadow focus-visible:shadow-[0_0_0_2px_var(--rf-color-focus)] dense:rounded-control dense:px-3 dense:py-2 dense:text-callout"
        {...rest}
      />
    </div>
  )
}
