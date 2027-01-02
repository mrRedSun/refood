import { logoShapes } from "../brand/logo.ts"
import { cx } from "../cx.ts"
import { logoColors } from "../theme/tokens.ts"

export interface LogoProps {
  /** Its size and place, such as `size-8`. */
  readonly className?: string
}

/**
 * refood's logo, beside the name. It draws its own tile, so it reads on every theme, and says nothing
 * to a screen reader, since the name next to it does.
 */
export const Logo = ({ className }: LogoProps) => {
  const { bowl, soup, cream, leaf } = logoShapes
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true" focusable="false" className={cx("shrink-0", className)}>
      <rect width="512" height="512" rx="112" fill={logoColors.tile} />
      <path d={bowl} fill={logoColors.bowl} />
      <ellipse {...soup} fill={logoColors.soup} />
      <path d={cream} fill={logoColors.cream} />
      <path d={leaf} fill={logoColors.leaf} />
    </svg>
  )
}
