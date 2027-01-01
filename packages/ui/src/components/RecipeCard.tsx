import { Fragment } from "react"
import { cx } from "../cx.ts"
import { DishArt } from "./DishArt.tsx"

export type RecipeThumbnail = { readonly kind: "photo"; readonly src: string } | { readonly kind: "art" }

export interface RecipeCardProps {
  readonly title: string
  /** Short facts such as time and servings, already formatted for the locale. */
  readonly details: readonly string[]
  /** A further remark, on a line of its own under the facts. */
  readonly note?: string | undefined
  /** Photos come from the dish photo finder or a Member's upload; the dish's colour and steam stand in until then. */
  readonly thumbnail: RecipeThumbnail
  readonly onOpen: () => void
  readonly className?: string
}

/** A Recipe in the library: a thumbnail, its title and two or three facts. */
export const RecipeCard = ({ title, details, note, thumbnail, onOpen, className }: RecipeCardProps) => (
  <button
    type="button"
    onClick={onOpen}
    className={cx(
      "group flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-sheet bg-surface text-left shadow-floating",
      "transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-popover active:translate-y-0 active:scale-[0.98] active:shadow-raised",
      "motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100",
      className
    )}
  >
    <span
      data-hero="photo"
      className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-surface-muted text-text-muted transition-colors group-hover:bg-surface-pressed"
    >
      {thumbnail.kind === "photo" ? (
        <img src={thumbnail.src} alt="" className="size-full object-cover" />
      ) : (
        <DishArt name={title} className="size-full" />
      )}
    </span>
    <span className="flex flex-col px-3.5 py-3">
      <span data-hero="title" className="line-clamp-2 text-callout font-semibold text-text">
        {title}
      </span>
      <span className="text-footnote text-text-muted">
        {/* A line breaks between two facts, not inside one. */}
        {details.map((detail, index) => (
          <Fragment key={detail}>
            {index === 0 ? null : " · "}
            <span className="inline-block">{detail}</span>
          </Fragment>
        ))}
      </span>
      {note === undefined ? null : <span className="text-footnote text-text-muted">{note}</span>}
    </span>
  </button>
)
