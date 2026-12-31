import type { ChatCardId, RecipeId } from "@refood/domain"
import { Option } from "effect"
import { useState } from "react"
import { useChatSession } from "./ChatSession.tsx"
import type { RecipeToolCard } from "./cards/RecipeCard.tsx"

/**
 * Planning and cooking need a saved Recipe, so a suggestion is saved first, with its Undo. A card of
 * a saved Recipe acts at once.
 */
export const useSaveFirst = (turnKey: number, cardId: ChatCardId, card: RecipeToolCard) => {
  const { saveSuggestion } = useChatSession()
  const [saving, setSaving] = useState<"idle" | "saving" | "failed">("idle")
  const recipeId = card._tag === "Recipe" ? Option.some(card.recipeId) : card.savedAs
  const withRecipe = (act: (id: RecipeId) => void) => {
    Option.match(recipeId, {
      onSome: act,
      onNone: () => {
        setSaving("saving")
        void saveSuggestion(turnKey, cardId).then((result) => {
          setSaving(Option.isSome(result) ? "idle" : "failed")
          if (Option.isSome(result)) act(result.value)
        })
      }
    })
  }
  return { recipeId, withRecipe, busy: saving === "saving", failed: saving === "failed" }
}
