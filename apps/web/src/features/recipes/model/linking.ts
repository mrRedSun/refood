import { type RecipeContent, stepWords } from "@refood/domain"
import { Option } from "effect"

// Which ingredient is chosen, by pointing at it, focusing it or tapping it: it is marked in the list
// and in every step that uses it.

export interface Linking {
  /** Kept by a tap or a click until it is tapped again. The position of an ingredient. */
  readonly pinned: Option.Option<number>
  /** Under the mouse or the keyboard focus, which shows over the pinned one while it lasts. */
  readonly pointed: Option.Option<number>
}

export const unlinked: Linking = { pinned: Option.none(), pointed: Option.none() }

export type LinkingEvent =
  | { readonly _tag: "Pointed"; readonly index: number }
  | { readonly _tag: "Left" }
  | { readonly _tag: "Toggled"; readonly index: number }
  | { readonly _tag: "Cleared" }

export const linkingReducer = (state: Linking, event: LinkingEvent): Linking => {
  switch (event._tag) {
    case "Pointed":
      return { ...state, pointed: Option.some(event.index) }
    case "Left":
      return { ...state, pointed: Option.none() }
    case "Toggled":
      // Unpinning also lets go of what is pointed at, or a tapped-off item would stay lit by its focus.
      return Option.contains(state.pinned, event.index)
        ? unlinked
        : { pinned: Option.some(event.index), pointed: state.pointed }
    case "Cleared":
      return unlinked
  }
}

export const chosenIngredient = ({ pinned, pointed }: Linking): Option.Option<number> =>
  Option.orElse(pointed, () => pinned)

/** The steps the ingredient at `index` goes into, by position. */
export const stepsUsing = (content: RecipeContent, index: number): readonly number[] =>
  content.steps.flatMap((step, position) =>
    (step.uses ?? []).some((use) => use.ingredient === index) ? [position] : []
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
