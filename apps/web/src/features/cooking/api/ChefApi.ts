import type { RecipeId, RecipeRevisionId, Servings, Locale } from "@refood/domain"
import { Context, Data, Effect } from "effect"

/** A mid-cook question, scoped to the revision on screen and the step the cook is on. */
export interface ChefQuestion {
  readonly recipeId: RecipeId
  readonly revisionId: RecipeRevisionId
  /** Zero-based. */
  readonly step: number
  readonly servings: Servings
  readonly locale: Locale
  readonly question: string
}

export class ChefUnavailable extends Data.TaggedError("ChefUnavailable")<{ readonly reason: "failed" | "notServed" }> {}

export interface ChefApiShape {
  /** Streams the answer: `onText` receives each new piece. Interrupting it stops the answer. */
  readonly ask: (question: ChefQuestion, onText: (piece: string) => void) => Effect.Effect<void, ChefUnavailable>
}

export class ChefApi extends Context.Service<ChefApi, ChefApiShape>()("@refood/web/ChefApi") {}

export const askChef = (question: ChefQuestion, onText: (piece: string) => void) =>
  Effect.flatMap(Effect.service(ChefApi), (api) => api.ask(question, onText))
