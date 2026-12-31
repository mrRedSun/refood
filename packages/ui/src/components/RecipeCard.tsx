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
      "group flex w-full cursor-pointer flex-col gap-2 rounded-lg text-left transition-transform duration-150 active:scale-[0.98]",
      className
    )}
  >
    <span className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-lg bg-surface-muted text-text-muted transition-colors group-hover:bg-surface-pressed">
      {thumbnail.kind === "photo" ? (
        <img src={thumbnail.src} alt="" className="size-full object-cover" />
      ) : (
        <Icon icon={thumbnail.icon} size={32} />
      )}
    </span>
    <span className="flex flex-col px-0.5">
      <span className="line-clamp-2 text-callout font-semibold text-text">{title}</span>
      <span className="text-footnote text-text-muted">{details.join(" · ")}</span>
    </span>
  </button>
)
