import type { ReactNode } from "react"
import { cx } from "../cx.ts"

/**
 * Words standing on the foot of a photo. The blurred darkening behind them is as tall as they are and
 * fades out above their first line, so they read on any photo. Its parent positions it, and the
 * photo lies below it.
 */
export const PhotoFoot = ({
  children,
  shaded,
  className
}: {
  readonly children: ReactNode
  /** A colour from the dish's name is already dark enough, so only a photo is shaded. */
  readonly shaded: boolean
  readonly className?: string
}) => (
  <div className="grid *:col-start-1 *:row-start-1">
    {shaded ? (
      <span aria-hidden="true" data-hero="shade" className="photo-foot pointer-events-none relative isolate -z-10" />
    ) : null}
    <div className={cx("min-w-0 pt-16", className)}>{children}</div>
  </div>
)
