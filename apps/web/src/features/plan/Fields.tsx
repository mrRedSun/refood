import { ChevronDown, Icon, IconButton, Minus, Plus } from "@refood/ui"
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

/** A native picker, which every phone and screen reader already knows. */
export const SelectField = <Value extends string>({
  label,
  value,
  options,
  onChange
}: {
  readonly label: string
  readonly value: Value
  readonly options: readonly SelectOption<Value>[]
  readonly onChange: (value: Value) => void
}) => {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <label htmlFor={id} className="text-footnote font-medium text-text-muted">
        {label}
      </label>
      <div className="relative">
        <select
          id={id}
          value={value}
          onChange={(event) => {
            const picked = options.find((option) => option.value === event.target.value)
            if (picked !== undefined) onChange(picked.value)
          }}
          className="h-12 w-full appearance-none rounded-md border border-border bg-surface pr-10 pl-4 text-body text-text outline-none transition-shadow focus-visible:shadow-[0_0_0_2px_var(--rf-color-focus)] dense:h-9 dense:pr-9 dense:pl-3 dense:text-callout"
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
          className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-text-muted dense:right-3"
        />
      </div>
    </div>
  )
}
