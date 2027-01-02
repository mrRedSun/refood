import { Check, ChefHat, CookingPot, cx, Drumstick, Flame, Icon, Salad, Soup, Wheat, type IconGlyph } from "@refood/ui"
import type { ReactNode } from "react"
import type { DishId, MealState } from "./sample.ts"

const marks: Readonly<Record<DishId | "pasta", { readonly icon: IconGlyph; readonly tone: string }>> = {
  soup: { icon: Soup, tone: "bg-dish-6" },
  schnitzel: { icon: Drumstick, tone: "bg-dish-3" },
  curry: { icon: Flame, tone: "bg-dish-5" },
  bowls: { icon: Salad, tone: "bg-dish-2" },
  sauce: { icon: CookingPot, tone: "bg-dish-1" },
  pasta: { icon: Wheat, tone: "bg-dish-4" }
}

const markSize = {
  sm: { box: "size-6 rounded-tag", icon: 14 },
  md: { box: "size-8 rounded-tag", icon: 18 },
  lg: { box: "size-12 rounded-control", icon: 26 }
} as const

/** A dish's sign: the same colour and picture wherever the dish is named, so it is found from afar. */
export const DishMark = ({
  dish,
  size = "md",
  className
}: {
  readonly dish: DishId | "pasta"
  readonly size?: keyof typeof markSize
  readonly className?: string
}) => (
  <span
    aria-hidden="true"
    className={cx(
      "inline-grid shrink-0 place-items-center text-on-photo",
      markSize[size].box,
      marks[dish].tone,
      className
    )}
  >
    <Icon icon={marks[dish].icon} size={markSize[size].icon} />
  </span>
)

/** How far a meal is: an empty circle, a half one and a full one. */
export const StateMark = ({ state, size = 18 }: { readonly state: MealState; readonly size?: number }) => (
  <svg aria-hidden="true" focusable="false" viewBox="0 0 18 18" width={size} height={size} className="shrink-0">
    <circle cx={9} cy={9} r={7.5} strokeWidth={1.75} className="fill-none stroke-accent" />
    {state === "uncooked" ? null : (
      <path
        d={state === "prepped" ? "M9 4.2a4.8 4.8 0 0 0 0 9.6z" : "M9 4.2a4.8 4.8 0 1 0 0 9.6a4.8 4.8 0 1 0 0-9.6z"}
        className="fill-accent"
      />
    )}
  </svg>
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
export const Meter = ({ share, className }: { readonly share: number; readonly className?: string }) => (
  <span aria-hidden="true" className={cx("block h-1.5 overflow-hidden rounded-tag bg-track", className)}>
    <span className="block h-full rounded-tag bg-accent" style={{ width: `${String(Math.min(1, share) * 100)}%` }} />
  </span>
)

/**
 * The one button that moves the cooking on. It is tall enough for an elbow, and says what comes after
 * it, so the next thing is known before it is pressed.
 */
export const BigAction = ({
  label,
  after,
  onPress,
  className
}: {
  readonly label: string
  readonly after?: string
  readonly onPress: () => void
  readonly className?: string
}) => (
  <button
    type="button"
    onClick={onPress}
    className={cx(
      "flex min-h-18 cursor-pointer items-center gap-4 rounded-tall bg-primary px-5 py-3 text-left text-on-primary shadow-card transition-[transform,opacity] duration-150 select-none hover:opacity-90 active:scale-[0.985]",
      className
    )}
  >
    <Icon icon={Check} size={28} className="shrink-0" />
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="text-step">{label}</span>
      {after === undefined ? null : <span className="text-callout opacity-80">{after}</span>}
    </span>
  </button>
)

export const ChefNote = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <p className="flex items-start gap-3 text-body text-text-muted">
    <Icon icon={ChefHat} size={22} className="mt-0.5 shrink-0 text-accent" />
    <span>
      <span className="sr-only">{label}: </span>
      {children}
    </span>
  </p>
)
