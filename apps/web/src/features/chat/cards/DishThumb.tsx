import { cx, DishArt } from "@refood/ui"
import { Option } from "effect"

/** A dish's photo, or the colour of its name where there is none. */
export const DishThumb = ({
  title,
  photo,
  className
}: {
  readonly title: string
  readonly photo: Option.Option<string>
  readonly className: string
}) => (
  <span aria-hidden="true" className={cx("relative block shrink-0 overflow-hidden rounded-md", className)}>
    {/* The colour stays underneath, so a photo that arrives late never leaves a blank. */}
    <DishArt name={title} className="absolute inset-0" />
    {Option.match(photo, {
      onNone: () => null,
      onSome: (url) => <img src={url} alt="" className="absolute inset-0 size-full object-cover" />
    })}
  </span>
)
