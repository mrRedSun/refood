import { Option } from "effect"
import type { Dish } from "./model/kitchen.ts"

/** Where the cooking of a dish is, in the router's terms. */
export const cookPage = ({ recipeId, locale, initialServings, plan }: Dish) => ({
  to: "/recipes/$recipeId/cook" as const,
  params: { recipeId },
  search: {
    servings: initialServings,
    lang: locale,
    ...Option.match(plan, { onNone: () => ({}), onSome: (week) => ({ plan: week }) })
  }
})
