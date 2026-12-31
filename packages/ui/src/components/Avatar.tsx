import { cx } from "../cx.ts"

export type AvatarSize = "sm" | "md" | "lg"

export interface AvatarProps {
  /** The Member's display name; its first letter stands in when there is no photo. */
  readonly name: string
  readonly src?: string
  readonly size?: AvatarSize
  readonly className?: string
}

const sizeClass: Readonly<Record<AvatarSize, string>> = {
  sm: "size-8 text-caption",
  md: "size-10 text-callout",
  lg: "size-16 text-title"
}

/** The first grapheme of a name, upper-cased, so a Cyrillic or accented initial stays whole. */
export const initialOf = (name: string): string => {
  const [first] = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name.trim())
  return first === undefined ? "" : first.segment.toLocaleUpperCase()
}

/** A Member's photo, or their initial. */
export const Avatar = ({ name, src, size = "md", className }: AvatarProps) => (
  <span
    className={cx(
      "inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-accent-soft font-semibold text-on-accent-soft",
      sizeClass[size],
      className
    )}
  >
    {src === undefined ? (
      <span aria-hidden="true">{initialOf(name)}</span>
    ) : (
      <img src={src} alt="" className="size-full object-cover" />
    )}
    <span className="sr-only">{name}</span>
  </span>
)
