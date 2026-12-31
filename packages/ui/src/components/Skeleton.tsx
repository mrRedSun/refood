import { cx } from "../cx.ts"

export interface SkeletonProps {
  /** Size and shape through utilities, e.g. `h-4 w-32 rounded-sm`. */
  readonly className?: string
}

/** A placeholder while content loads. Pulses gently, and holds still under reduced motion. */
export const Skeleton = ({ className }: SkeletonProps) => (
  <span
    aria-hidden="true"
    data-skeleton=""
    className={cx("block animate-shimmer rounded-sm bg-surface-muted motion-reduce:animate-none", className)}
  />
)
