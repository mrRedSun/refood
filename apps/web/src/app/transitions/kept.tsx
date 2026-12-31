import type { RecipeContent, RecipeId } from "@refood/domain"
import type { Option } from "effect"
import { createContext, use, useState, type ReactNode } from "react"
import type { RecipePhoto, RecipeRecord } from "../../features/recipes/api/RecipeApi.ts"

/** What a Recipe's page can show before the Recipe is read. */
export interface Preview {
  readonly content: RecipeContent
  readonly photo: Option.Option<RecipePhoto>
}

/**
 * What screens have already shown, so the next one is drawn whole while its data is read again: a
 * transition needs both ends on screen at once. It lives as long as the signed-in shell.
 */
export interface Kept {
  readonly previews: Map<RecipeId, Preview>
  /** The library's Recipes, by search text. */
  readonly libraries: Map<string, readonly RecipeRecord[]>
}

const KeptContext = createContext<Kept | undefined>(undefined)

export const useKept = (): Kept | undefined => use(KeptContext)

export const KeptProvider = ({ children }: { readonly children: ReactNode }) => {
  const [kept] = useState<Kept>(() => ({ previews: new Map(), libraries: new Map() }))
  return <KeptContext value={kept}>{children}</KeptContext>
}
