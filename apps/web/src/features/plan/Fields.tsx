import { ChevronDown, cx, Icon, IconButton, Minus, Plus } from "@refood/ui"
import { useId } from "react"
import { useI18n } from "../../i18n/I18n.tsx"

export const maxServings = 100

/** Servings, one step at a time, with 44px buttons. */
export const ServingsStepper = ({
  value,
  onChange
}: {
  readonly value: number
  readonly onChange: (value: number) => void
}) => {
  const { t } = useI18n()
  return (
    <div role="group" aria-label={t.plan.servings} className="flex items-center justify-between gap-3">
      <span className="text-body text-text">{t.plan.servings}</span>
      <span className="flex items-center gap-3">
        <IconButton
          icon={Minus}
          variant="filled"
          label={t.plan.fewer}
          disabled={value <= 1}
          onClick={() => {
            onChange(value - 1)
          }}
        />
        <output aria-live="polite" className="min-w-8 text-center text-headline tabular-nums text-text">
          {value}
        </output>
        <IconButton
          icon={Plus}
          variant="filled"
          label={t.plan.more}
          disabled={value >= maxServings}
          onClick={() => {
            onChange(value + 1)
          }}
        />
      </span>
    </div>
  )
}

export interface SelectOption<Value extends string> {
  readonly value: Value
  readonly label: string
}

interface SelectProps<Value extends string> {
  readonly value: Value
  readonly options: readonly SelectOption<Value>[]
  readonly onChange: (value: Value) => void
}

const selectSizes = {
  /** As tall as the text fields beside it. */
  field:
    "h-12 w-full rounded-tall pl-4 pr-10 text-body dense:h-9 dense:rounded-control dense:pl-3 dense:pr-9 dense:text-callout",
  /** As small as a line of a list, and as wide as its words. */
  line: "h-11 max-w-full rounded-control pl-3 pr-9 text-footnote dense:h-9"
} as const

/** A native picker, which every phone and screen reader already knows, in the one style they all have. */
export const Select = <Value extends string>({
  value,
  options,
  onChange,
  size = "field",
  ...named
}: SelectProps<Value> & {
  readonly size?: keyof typeof selectSizes
  readonly id?: string
  readonly "aria-label"?: string
}) => (
  <div className="relative max-w-full">
    <select
      {...named}
      value={value}
      onChange={(event) => {
        const picked = options.find((option) => option.value === event.target.value)
        if (picked !== undefined) onChange(picked.value)
      }}
      className={cx(
        "appearance-none border border-border bg-surface text-text outline-none transition-shadow focus-visible:shadow-[0_0_0_2px_var(--rf-color-focus)]",
        selectSizes[size]
      )}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
    <Icon
      icon={ChevronDown}
      size={18}
      className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-text-muted"
    />
  </div>
)

/** A `Select` under its label. */
export const SelectField = <Value extends string>({
  label,
  ...select
}: SelectProps<Value> & { readonly label: string }) => {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <label htmlFor={id} className="text-footnote font-medium text-text-muted">
        {label}
      </label>
      <Select id={id} {...select} />
    </div>
  )
}
