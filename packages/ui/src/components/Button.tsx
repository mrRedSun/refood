import type { ButtonHTMLAttributes, ReactNode, Ref } from "react"
import { cx } from "../cx.ts"
import { Icon, type IconGlyph } from "../icons.tsx"

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger"
export type ButtonSize = "md" | "lg"

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  readonly variant?: ButtonVariant
  readonly size?: ButtonSize
  /** A leading icon. */
  readonly icon?: IconGlyph
  readonly fullWidth?: boolean
  readonly children: ReactNode
  readonly ref?: Ref<HTMLButtonElement>
}

const variantClass: Readonly<Record<ButtonVariant, string>> = {
  primary: "bg-primary text-on-primary shadow-card hover:opacity-90 active:shadow-raised",
  secondary: "border border-border bg-surface text-text shadow-raised hover:bg-surface-muted active:bg-surface-pressed",
  ghost: "bg-transparent text-text hover:bg-surface-muted",
  danger: "bg-transparent text-danger hover:bg-surface-muted"
}

const sizeClass: Readonly<Record<ButtonSize, string>> = {
  md: "min-h-11 rounded-control px-5 py-2.5 text-callout dense:min-h-9 dense:px-3.5 dense:py-2 dense:text-footnote",
  lg: "min-h-13 rounded-tall px-6 py-3 text-body dense:min-h-10 dense:rounded-control dense:px-5 dense:py-2 dense:text-callout"
}

/**
 * A labelled action. One primary Button per screen; the rest are secondary or ghost.
 * A label that wraps keeps its padding from the edges; the height alone sets the minimum.
 */
export const Button = ({
  variant = "primary",
  size = "md",
  icon,
  fullWidth = false,
  className,
  type = "button",
  children,
  ...rest
}: ButtonProps) => (
  <button
    type={type}
    className={cx(
      "inline-flex select-none items-center justify-center gap-2 font-medium",
      "transition-[transform,background-color,opacity] duration-150 ease-out active:scale-[0.97]",
      "cursor-pointer disabled:pointer-events-none disabled:opacity-40",
      variantClass[variant],
      sizeClass[size],
      fullWidth && "w-full dense:w-auto dense:self-end",
      className
    )}
    {...rest}
  >
    {icon === undefined ? null : <Icon icon={icon} size={size === "lg" ? 20 : 18} />}
    <span className="text-balance text-center">{children}</span>
  </button>
)
