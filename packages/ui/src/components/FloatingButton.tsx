import type { ButtonHTMLAttributes, Ref } from "react"
import { cx } from "../cx.ts"
import { Icon, type IconGlyph } from "../icons.tsx"

export type FloatingButtonTone =
  /** Frosted, over a page that scrolls behind it. */
  | "glass"
  /** Frosted, over a photo. */
  | "photo"
  /** The one filled button on a photo. */
  | "photoAction"

export interface FloatingButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> {
  readonly icon: IconGlyph
  readonly label: string
  readonly tone?: FloatingButtonTone
  /** Draws the glyph filled, as a saved bookmark is. */
  readonly filled?: boolean
  readonly ref?: Ref<HTMLButtonElement>
}

const toneClass: Readonly<Record<FloatingButtonTone, string>> = {
  glass: "glass glass-rim text-text shadow-floating",
  photo: "border border-photo-rim bg-photo-button text-on-photo backdrop-blur-sm",
  photoAction: "bg-photo-action text-on-photo-action"
}

/** An icon button that floats over a page or a photo: 44px wherever it is. */
export const FloatingButton = ({
  icon,
  label,
  tone = "glass",
  filled = false,
  className,
  type = "button",
  ...rest
}: FloatingButtonProps) => (
  <button
    type={type}
    aria-label={label}
    title={label}
    className={cx(
      "inline-flex size-11 shrink-0 cursor-pointer select-none items-center justify-center rounded-control",
      "transition-[transform,opacity] duration-150 ease-out active:scale-[0.93] motion-reduce:active:scale-100",
      "disabled:pointer-events-none disabled:opacity-50",
      toneClass[tone],
      className
    )}
    {...rest}
  >
    <Icon icon={icon} size={22} className={filled ? "fill-current" : undefined} />
  </button>
)
