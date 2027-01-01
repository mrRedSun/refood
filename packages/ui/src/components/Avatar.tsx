import { useState } from "react"
import { cx } from "../cx.ts"

export type AvatarSize = "xs" | "sm" | "md" | "lg" | "xl"

export interface AvatarProps {
  /** The Member's display name; its first letter stands in when there is no photo. */
  readonly name: string
  readonly src?: string
  readonly size?: AvatarSize
  readonly className?: string
}

const sizeClass: Readonly<Record<AvatarSize, string>> = {
  xs: "size-6 text-caption",
  sm: "size-8 text-caption",
  md: "size-10 text-callout",
  lg: "size-16 text-title",
  xl: "size-24 text-display"
}

/** The first grapheme of a name, upper-cased, so a Cyrillic or accented initial stays whole. */
export const initialOf = (name: string): string => {
  const [first] = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name.trim())
  return first === undefined ? "" : first.segment.toLocaleUpperCase()
}

/** A Member's photo, or their initial when there is none or it cannot be loaded. */
export const Avatar = ({ name, src, size = "md", className }: AvatarProps) => {
  const [broken, setBroken] = useState<string>()
  return (
    <span
      className={cx(
        "inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-accent-soft font-semibold text-on-accent-soft",
        sizeClass[size],
        className
      )}
    >
      {src === undefined || src === broken ? (
        <span aria-hidden="true">{initialOf(name)}</span>
      ) : (
        <img
          src={src}
          alt=""
          className="size-full object-cover"
          onError={() => {
            setBroken(src)
          }}
        />
      )}
      <span className="sr-only">{name}</span>
    </span>
  )
}
