import { type RecipeContent, stepWords } from "@refood/domain"
import { Option } from "effect"

// Which ingredient and which steps belong together. An ingredient or a step is chosen by pointing at
// it, focusing it or tapping it, and whatever it is linked with is highlighted.

export type Target =
  /** `at` is the step whose chip was used, none for the ingredient list, so details open there. */
  | { readonly _tag: "Ingredient"; readonly index: number; readonly at: Option.Option<number> }
  | { readonly _tag: "Step"; readonly index: number }

export const ingredientTarget = (index: number, at: Option.Option<number> = Option.none()): Target => ({
  _tag: "Ingredient",
  index,
  at
})

export const stepTarget = (index: number): Target => ({ _tag: "Step", index })

export const sameTarget = (left: Target, right: Target): boolean => {
  if (left._tag === "Step") return right._tag === "Step" && left.index === right.index
  return (
    right._tag === "Ingredient" &&
    left.index === right.index &&
    Option.getOrElse(left.at, () => -1) === Option.getOrElse(right.at, () => -1)
  )
}

export interface Linking {
  /** Kept by a tap or a click until it is tapped again. */
  readonly pinned: Option.Option<Target>
  /** Under the mouse or the keyboard focus, which shows over the pinned one while it lasts. */
  readonly pointed: Option.Option<Target>
}

export const unlinked: Linking = { pinned: Option.none(), pointed: Option.none() }

export type LinkingEvent =
  | { readonly _tag: "Pointed"; readonly target: Target }
  | { readonly _tag: "Left" }
  | { readonly _tag: "Toggled"; readonly target: Target }
  | { readonly _tag: "Cleared" }

export const linkingReducer = (state: Linking, event: LinkingEvent): Linking => {
  switch (event._tag) {
    case "Pointed":
      return { ...state, pointed: Option.some(event.target) }
    case "Left":
      return { ...state, pointed: Option.none() }
    case "Toggled":
      // Unpinning also lets go of what is pointed at, or a tapped-off item would stay lit by its focus.
      return Option.exists(state.pinned, (pinned) => sameTarget(pinned, event.target))
        ? unlinked
        : { pinned: Option.some(event.target), pointed: state.pointed }
    case "Cleared":
      return unlinked
  }
}

export const activeTarget = ({ pinned, pointed }: Linking): Option.Option<Target> =>
  Option.orElse(pointed, () => pinned)

/** The steps the ingredient at `index` goes into, by position. */
export const stepsUsing = (content: RecipeContent, index: number): readonly number[] =>
  content.steps.flatMap((step, position) =>
    (step.uses ?? []).some((use) => use.ingredient === index) ? [position] : []
  )

export const ingredientIsLinked = (content: RecipeContent, active: Option.Option<Target>, index: number): boolean =>
  Option.exists(active, (target) =>
    target._tag === "Ingredient"
      ? target.index === index
      : (content.steps[target.index]?.uses ?? []).some((use) => use.ingredient === index)
  )

export const stepIsLinked = (content: RecipeContent, active: Option.Option<Target>, position: number): boolean =>
  Option.exists(active, (target) =>
    target._tag === "Step" ? target.index === position : stepsUsing(content, target.index).includes(position)
  )

/** The ingredients under their group headings, each with its position, in the order groups first appear. */
export const ingredientGroups = (content: RecipeContent) => {
  const groups = new Map<string, number[]>()
  content.ingredients.forEach((ingredient, index) => {
    const name = ingredient.group ?? ""
    groups.set(name, [...(groups.get(name) ?? []), index])
  })
  return [...groups].map(([name, positions]) => ({
    name,
    entries: positions.flatMap((index) => {
      const ingredient = content.ingredients[index]
      return ingredient === undefined ? [] : [{ index, ingredient }]
    })
  }))
}

/** A mass, volume or count written in a step's own words, which scaling cannot reach. */
const writtenAmount = /\d\s*(?:g|kg|ml|l|pcs|г|кг|мл|л|шт)(?![\p{L}])/iu

export const stepsStateAmounts = (content: RecipeContent): boolean =>
  content.steps.some((step) => writtenAmount.test(stepWords(step)))
