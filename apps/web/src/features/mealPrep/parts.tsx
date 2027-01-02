// The signs the screens of a MealPrep share, drawn large enough to be read from the counter.
import { Check, ChefHat, cx, Icon, type IconGlyph } from "@refood/ui"
import type { ReactNode } from "react"
import { useI18n } from "../../i18n/I18n.tsx"

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })
const firstLetter = (name: string): string => segmenter.segment(name.trim()).containing(0)?.segment ?? ""

const tones = ["bg-dish-1", "bg-dish-2", "bg-dish-3", "bg-dish-4", "bg-dish-5", "bg-dish-6"] as const

const markSize = {
  sm: "size-6 rounded-tag text-footnote",
  md: "size-8 rounded-tag text-callout",
  lg: "size-12 rounded-control text-title"
} as const

/** A dish's sign: the same colour and letter wherever the dish is named, so it is found from afar. */
export const DishMark = ({
  dish,
  name,
  size = "md",
  className
}: {
  /** The dish's place in the MealPrep, from 0. */
  readonly dish: number
  readonly name: string
  readonly size?: keyof typeof markSize
  readonly className?: string
}) => (
  <span
    aria-hidden="true"
    className={cx(
      "inline-grid shrink-0 place-items-center font-bold text-on-photo uppercase",
      markSize[size],
      tones[dish % tones.length],
      className
    )}
  >
    {firstLetter(name)}
  </span>
)

/** A large tick, to be hit with a knuckle. */
export const BigTick = ({ on }: { readonly on: boolean }) => (
  <svg aria-hidden="true" focusable="false" viewBox="0 0 36 36" className="size-9 shrink-0">
    <circle
      cx={18}
      cy={18}
      r={16.5}
      strokeWidth={2}
      className={on ? "fill-accent stroke-accent" : "fill-none stroke-border-strong"}
    />
    {on ? (
      <path
        d="M11 18.5l5 5 9.5-10.5"
        strokeWidth={2.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="fill-none stroke-on-accent"
      />
    ) : null}
  </svg>
)

/** The line that fills as something cooks. */
export const Meter = ({ share }: { readonly share: number }) => (
  <span aria-hidden="true" className="block h-1.5 w-full overflow-hidden rounded-tag bg-track">
    <span
      className="block h-full rounded-tag bg-accent"
      style={{ width: `${String(Math.max(0, Math.min(1, share)) * 100)}%` }}
    />
  </span>
)

/**
 * The one button that moves the cooking on. It is tall enough for an elbow, and says what comes after
 * it, so the next thing is known before it is pressed.
 */
export const BigAction = ({
  label,
  after,
  icon = Check,
  onPress,
  disabled = false,
  className
}: {
  readonly label: string
  readonly after?: string | undefined
  readonly icon?: IconGlyph
  readonly onPress: () => void
  readonly disabled?: boolean
  readonly className?: string
}) => (
  <button
    type="button"
    onClick={onPress}
    disabled={disabled}
    className={cx(
      "flex min-h-18 min-w-0 cursor-pointer items-center gap-4 rounded-tall bg-primary px-5 py-3 text-left text-on-primary shadow-card transition-[transform,opacity] duration-150 select-none hover:opacity-90 active:scale-[0.985] disabled:cursor-default disabled:opacity-50",
      className
    )}
  >
    <Icon icon={icon} size={28} className="shrink-0" />
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="text-step">{label}</span>
      {after === undefined ? null : <span className="text-callout">{after}</span>}
    </span>
  </button>
)

export const ChefNote = ({ children }: { readonly children: ReactNode }) => {
  const { t } = useI18n()
  return (
    <p className="flex items-start gap-3 text-body text-text-muted">
      <Icon icon={ChefHat} size={22} className="mt-0.5 shrink-0 text-accent" />
      <span>
        <span className="sr-only">{t.mealPrep.note}: </span>
        {children}
      </span>
    </p>
  )
}
