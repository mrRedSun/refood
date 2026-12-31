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
  primary: "bg-primary text-on-primary hover:opacity-90",
  secondary: "bg-surface-muted text-text hover:bg-surface-pressed",
  ghost: "bg-transparent text-text hover:bg-surface-muted",
  danger: "bg-transparent text-danger hover:bg-surface-muted"
}

const sizeClass: Readonly<Record<ButtonSize, string>> = {
  md: "min-h-11 px-5 text-callout",
  lg: "min-h-13 px-6 text-body"
}

/** A labelled action. One primary Button per screen; the rest are secondary or ghost. */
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
      "inline-flex select-none items-center justify-center gap-2 rounded-full font-medium",
      "transition-[transform,background-color,opacity] duration-150 ease-out active:scale-[0.97]",
      "disabled:pointer-events-none disabled:opacity-40",
      variantClass[variant],
      sizeClass[size],
      fullWidth && "w-full",
      className
    )}
    {...rest}
  >
    {icon === undefined ? null : <Icon icon={icon} size={size === "lg" ? 20 : 18} />}
    <span>{children}</span>
  </button>
)
