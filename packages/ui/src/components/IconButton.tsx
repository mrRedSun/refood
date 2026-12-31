import type { ButtonHTMLAttributes, Ref } from "react"
import { cx } from "../cx.ts"
import { Icon, type IconGlyph } from "../icons.tsx"

export type IconButtonVariant = "ghost" | "filled" | "primary"

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> {
  readonly icon: IconGlyph
  /** The translated accessible name; an icon-only control has no other. */
  readonly label: string
  readonly variant?: IconButtonVariant
  readonly ref?: Ref<HTMLButtonElement>
}

const variantClass: Readonly<Record<IconButtonVariant, string>> = {
  ghost: "bg-transparent text-text hover:bg-surface-muted",
  filled: "bg-surface-muted text-text hover:bg-surface-pressed",
  primary: "bg-primary text-on-primary hover:opacity-90"
}

/** An icon-only control: 44px, or 36px in compact density. */
export const IconButton = ({
  icon,
  label,
  variant = "ghost",
  className,
  type = "button",
  ...rest
}: IconButtonProps) => (
  <button
    type={type}
    aria-label={label}
    title={label}
    className={cx(
      "inline-flex size-11 shrink-0 cursor-pointer select-none items-center justify-center rounded-full dense:size-9 dense:rounded-md",
      "transition-[transform,background-color,opacity] duration-150 ease-out active:scale-[0.94]",
      "disabled:pointer-events-none disabled:opacity-40",
      variantClass[variant],
      className
    )}
    {...rest}
  >
    <Icon icon={icon} size={20} />
  </button>
)
