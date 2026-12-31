import { Fragment } from "react"
import { cx } from "../cx.ts"
import { Icon, type IconGlyph } from "../icons.tsx"

export type RecipeThumbnail =
  { readonly kind: "photo"; readonly src: string } | { readonly kind: "glyph"; readonly icon: IconGlyph }

export interface RecipeCardProps {
  readonly title: string
  /** Short facts such as time and servings, already formatted for the locale. */
  readonly details: readonly string[]
  /** Photos come from the dish photo finder or a Member's upload; a glyph stands in until then. */
  readonly thumbnail: RecipeThumbnail
  readonly onOpen: () => void
  readonly className?: string
}

/** A Recipe in the library: a thumbnail, its title and two or three facts. */
export const RecipeCard = ({ title, details, thumbnail, onOpen, className }: RecipeCardProps) => (
  <button
    type="button"
    onClick={onOpen}
    className={cx(
      "group flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-surface text-left shadow-card",
      "transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-floating active:translate-y-0 active:scale-[0.98] active:shadow-raised",
      "motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100",
      className
    )}
  >
    <span className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-surface-muted text-text-muted transition-colors group-hover:bg-surface-pressed">
      {thumbnail.kind === "photo" ? (
        <img src={thumbnail.src} alt="" className="size-full object-cover" />
      ) : (
        <Icon icon={thumbnail.icon} size={32} />
      )}
    </span>
    <span className="flex flex-col px-2.5 py-2.5">
      <span className="line-clamp-2 text-callout font-semibold text-text">{title}</span>
      <span className="text-footnote text-text-muted">
        {/* A line breaks between two facts, not inside one. */}
        {details.map((detail, index) => (
          <Fragment key={detail}>
            {index === 0 ? null : " · "}
            <span className="inline-block">{detail}</span>
          </Fragment>
        ))}
      </span>
    </span>
  </button>
)
