import { cx, DishArt } from "@refood/ui"
import { Option } from "effect"
import type { RecipePhoto } from "../api/RecipeApi.ts"

/**
 * The photo of a card or a page, as the one box a transition carries between them. The dish's colour
 * stays underneath and, where a smaller copy has been shown already, so does that, so a photo that is
 * still on its way never leaves a blank.
 */
export const HeroPhoto = ({
  title,
  photo,
  underlay = false,
  shaded = false,
  className
}: {
  readonly title: string
  readonly photo: Option.Option<RecipePhoto>
  readonly underlay?: boolean
  /** Words stand on its foot, over a shade. */
  readonly shaded?: boolean
  readonly className?: string
}) => (
  <div
    data-hero="photo"
    data-shaded={shaded && Option.isSome(photo) ? "" : undefined}
    className={cx("absolute inset-0", className)}
  >
    <DishArt name={title} className="absolute inset-0" />
    {Option.match(photo, {
      onNone: () => null,
      onSome: (found) => (
        <>
          {underlay ? (
            <img src={found.thumbnailUrl} alt="" className="absolute inset-0 size-full object-cover" />
          ) : null}
          <img src={found.url} alt="" className="absolute inset-0 size-full object-cover" />
        </>
      )
    })}
  </div>
)
