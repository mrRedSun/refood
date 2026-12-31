import type { ChatCardId, ToolCard } from "@refood/domain"
import { Button } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { useState } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { amountText } from "../recipes/model/amounts.ts"
import { UndoableCard } from "../undo/UndoableCard.tsx"
import { useChatSession } from "./ChatSession.tsx"
import type { Recorded } from "./turn.ts"

type Suggestion = Extract<ToolCard, { readonly _tag: "Suggestion" }>

export interface SuggestionCardProps {
  readonly turnKey: number
  readonly cardId: ChatCardId
  readonly card: Suggestion
  /** The checkpoint of a save made here, with where its Undo stands. */
  readonly saved: Option.Option<Recorded>
}

type Saving = "idle" | "saving" | "failed"

/**
 * A Recipe the chef suggested: readable before it is saved, and saved exactly as shown. The reply's
 * text does not repeat the Recipe, so this card is where it is read.
 */
export const SuggestionCard = ({ turnKey, cardId, card, saved }: SuggestionCardProps) => {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const { saveSuggestion, undo } = useChatSession()
  const [saving, setSaving] = useState<Saving>("idle")
  const { content } = card
  return (
    <section aria-label={content.title} className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3">
      <h3 className="text-headline text-text">{content.title}</h3>
      {content.description === undefined ? null : (
        <p className="text-callout text-text-muted">{content.description}</p>
      )}
      <details className="text-callout text-text">
        <summary className="flex min-h-11 cursor-pointer items-center">{t.chat.showRecipe}</summary>
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {content.ingredients.map((ingredient, index) => (
            <li key={index}>
              {ingredient.name}: {amountText(t, locale, ingredient)}
            </li>
          ))}
        </ul>
        <ol className="mt-3 flex list-decimal flex-col gap-2 pl-5">
          {content.steps.map((step, index) => (
            <li key={index}>{step.text}</li>
          ))}
        </ol>
      </details>
      {Option.match(card.savedAs, {
        onNone: () => (
          <Button
            variant="secondary"
            disabled={saving === "saving"}
            onClick={() => {
              setSaving("saving")
              void saveSuggestion(turnKey, cardId).then((done) => {
                setSaving(done ? "idle" : "failed")
              })
            }}
          >
            {t.chat.saveRecipe}
          </Button>
        ),
        onSome: (recipeId) => (
          <Button
            variant="secondary"
            onClick={() => {
              void navigate({ to: "/recipes/$recipeId", params: { recipeId } })
            }}
          >
            {t.chat.openRecipe}
          </Button>
        )
      })}
      {saving === "failed" ? (
        <p role="alert" className="text-footnote text-danger">
          {t.chat.saveFailed}
        </p>
      ) : null}
      {Option.match(saved, {
        onNone: () => null,
        onSome: (recorded) => (
          <UndoableCard
            title={t.chat.savedRecipe}
            changes={[{ kind: "added", text: content.title }]}
            state={recorded.undo}
            onUndo={() => {
              undo(turnKey, recorded.checkpointId)
            }}
          />
        )
      })}
    </section>
  )
}
