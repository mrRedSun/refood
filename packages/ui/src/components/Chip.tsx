import { motion } from "motion/react"
import { useId, useRef, type KeyboardEvent } from "react"
import { cx } from "../cx.ts"
import { Check, Icon } from "../icons.tsx"
import { useSpring } from "../motion/reducedMotion.ts"

export interface ChipProps {
  readonly label: string
  readonly selected: boolean
  readonly onToggle: (selected: boolean) => void
  readonly className?: string
}

/**
 * A filter that is on or off. Use a few, in one row; they are not decoration. One that is on is solid
 * and carries a check, one that is off is outlined, so the two differ by more than a shade.
 */
export const Chip = ({ label, selected, onToggle, className }: ChipProps) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={() => {
      onToggle(!selected)
    }}
    className={cx(
      "inline-flex min-h-11 shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-control px-4 text-callout font-medium dense:min-h-8 dense:px-3 dense:text-footnote",
      "transition-[background-color,color,transform] duration-150 active:scale-[0.97]",
      "border",
      selected
        ? "border-transparent bg-primary text-on-primary shadow-raised"
        : "border-border-strong bg-surface text-text hover:bg-surface-muted",
      className
    )}
  >
    {selected ? <Icon icon={Check} size={16} /> : null}
    {label}
  </button>
)

export interface ToggleProps {
  readonly checked: boolean
  readonly onChange: (checked: boolean) => void
  /** The switch's accessible name. */
  readonly label: string
  readonly className?: string
}

/** An on/off switch. */
export const Toggle = ({ checked, onChange, label, className }: ToggleProps) => {
  const { transition } = useSpring("snappy")
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => {
        onChange(!checked)
      }}
      className={cx("inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center", className)}
    >
      <span
        className={cx(
          "flex h-7.5 w-12.5 items-center rounded-full p-0.5 transition-colors duration-200",
          checked ? "justify-end bg-accent" : "justify-start bg-border-strong"
        )}
      >
        <motion.span layout transition={transition} className="size-6.5 rounded-full bg-selected shadow-raised" />
      </span>
    </button>
  )
}

export interface SegmentedOption<Value extends string> {
  readonly value: Value
  readonly label: string
}

export interface SegmentedControlProps<Value extends string> {
  readonly options: readonly SegmentedOption<Value>[]
  readonly value: Value
  readonly onChange: (value: Value) => void
  /** The group's accessible name. */
  readonly label: string
  /**
   * For four choices or long names: two columns where the control is narrow, one row where it has
   * 32rem, so no name is cut off.
   */
  readonly wrap?: boolean
  readonly className?: string
}

/** One choice out of a few, such as the theme. Arrow keys move the choice, as in a radio group. */
export const SegmentedControl = <Value extends string>({
  options,
  value,
  onChange,
  label,
  wrap = false,
  className
}: SegmentedControlProps<Value>) => {
  const layoutId = useId()
  const group = useRef<HTMLDivElement>(null)
  const { transition } = useSpring("layout")

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0
    if (step === 0) return
    event.preventDefault()
    const index = options.findIndex((option) => option.value === value)
    const next = options[(index + step + options.length) % options.length]
    if (next === undefined) return
    onChange(next.value)
    group.current?.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus()
  }

  const radios = (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cx(
        "bg-surface-muted nest-control-1 dense:nest-control-0.5",
        wrap ? "grid grid-cols-2 @lg:flex" : "flex",
        className
      )}
    >
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            data-value={option.value}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              onChange(option.value)
            }}
            className={cx(
              "relative min-h-11 flex-1 cursor-pointer rounded-control px-3 text-callout font-medium transition-colors duration-150 dense:min-h-8 dense:text-footnote",
              selected ? "text-on-selected" : "text-text-muted hover:text-text"
            )}
          >
            {selected ? (
              <motion.span
                layoutId={layoutId}
                transition={transition}
                className="selected-mark absolute inset-0 rounded-control shadow-card"
              />
            ) : null}
            <span className="relative">{option.label}</span>
          </button>
        )
      })}
    </div>
  )

  return wrap ? <div className="@container">{radios}</div> : radios
}
