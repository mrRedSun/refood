import { Minus, Plus } from "../icons.tsx"
import { IconButton } from "./IconButton.tsx"

export interface StepperProps {
  /** The value with its unit, already formatted, such as "4 порції". */
  readonly valueLabel: string
  readonly value: number
  readonly min: number
  readonly max: number
  readonly decreaseLabel: string
  readonly increaseLabel: string
  readonly onChange: (value: number) => void
}

/** A whole number changed one at a time, such as servings. Each change is announced. */
export const Stepper = ({ valueLabel, value, min, max, decreaseLabel, increaseLabel, onChange }: StepperProps) => (
  <div className="flex items-center gap-1 rounded-full bg-surface-muted p-1">
    <IconButton
      icon={Minus}
      label={decreaseLabel}
      disabled={value <= min}
      onClick={() => {
        onChange(value - 1)
      }}
    />
    <output className="min-w-24 text-center text-callout font-medium tabular-nums text-text">{valueLabel}</output>
    <IconButton
      icon={Plus}
      label={increaseLabel}
      disabled={value >= max}
      onClick={() => {
        onChange(value + 1)
      }}
    />
  </div>
)
