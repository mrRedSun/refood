import type { RecipeContent, RecipeId, WeekView } from "@refood/domain"
import { Option } from "effect"
import { createContext, use, useEffect, useState, type ReactNode } from "react"
import type { Week } from "../../api/planApi.ts"
import type { RecipePhoto, RecipeRecord } from "../../features/recipes/api/RecipeApi.ts"
import { useMember } from "../../session/Session.tsx"
import { forgetOrigin } from "./travel.ts"

/** What a Recipe's page can show before the Recipe is read. */
export interface Preview {
  readonly content: RecipeContent
  readonly photo: Option.Option<RecipePhoto>
}

/**
 * What screens have already shown, so the next one is drawn whole while its data is read again: a
 * transition needs both ends on screen at once. It is one Member's view of one Household: signing
 * out drops it with the shell, and another Member or Household starts it afresh.
 */
export interface Kept {
  readonly previews: Map<RecipeId, Preview>
  /** The library's Recipes, by search text. */
  readonly libraries: Map<string, readonly RecipeRecord[]>
  /** The plan's weeks, so that coming back to one draws its meals where they were. */
  readonly weeks: Map<Week, WeekView>
}

const KeptContext = createContext<Kept | undefined>(undefined)

export const useKept = (): Kept | undefined => use(KeptContext)

const empty = (owner: string): Kept & { readonly owner: string } => ({
  owner,
  previews: new Map(),
  libraries: new Map(),
  weeks: new Map()
})

export const KeptProvider = ({ children }: { readonly children: ReactNode }) => {
  const member = useMember()
  const household = member === undefined ? "" : Option.getOrElse(member.householdId, () => "")
  const owner = `${member?.id ?? ""}/${household}`
  const [kept, setKept] = useState(() => empty(owner))
  // Replaced during the render, so nothing below ever reads another owner's.
  if (kept.owner !== owner) setKept(empty(owner))
  // The card a page was opened from belongs to the same owner.
  useEffect(() => forgetOrigin, [owner])
  return <KeptContext value={kept}>{children}</KeptContext>
}
