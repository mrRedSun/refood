import type { Effect, Exit } from "effect"
import { createContext, use, type ReactNode } from "react"
import type { ChefApi } from "../features/cooking/api/ChefApi.ts"
import type { RecipeApi } from "../features/recipes/api/RecipeApi.ts"
import type { WebApi } from "./WebApi.ts"

/** Every service the one runtime provides. */
export type AppServices = WebApi | RecipeApi | ChefApi

/**
 * Runs an Effect that needs the api, on the one runtime that `src/main.tsx` builds. Components get it
 * from context, so a test can hand them a runtime over a fake `WebApi`.
 */
export type Run = <A, E>(
  effect: Effect.Effect<A, E, AppServices>,
  options?: { readonly signal?: AbortSignal }
) => Promise<Exit.Exit<A, E>>

const RunContext = createContext<Run | undefined>(undefined)

export const RunProvider = ({ run, children }: { readonly run: Run; readonly children: ReactNode }) => (
  <RunContext value={run}>{children}</RunContext>
)

export const useRun = (): Run => {
  const run = use(RunContext)
  // A view rendered outside RunProvider is a wiring mistake in the app or a test, not a runtime state.
  if (run === undefined) throw new Error("useRun needs a RunProvider above it")
  return run
}
