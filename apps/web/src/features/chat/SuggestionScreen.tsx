import { scaleRecipe, Servings, type ChatCardId, type ChatThreadId } from "@refood/domain"
import { Bookmark, Button, CalendarDays, ChefHat, CloudOff, Skeleton } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { useEffect, useState } from "react"
import { EmptyState } from "../../components/EmptyState.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { AddToPlanSheet, type Planned } from "../plan/AddToPlanSheet.tsx"
import { toPhoto } from "../recipes/api/RecipeApi.ts"
import { RecipePage } from "../recipes/views/RecipePage.tsx"
import { UndoableCard } from "../undo/UndoableCard.tsx"
import type { RecipeToolCard } from "./cards/RecipeCard.tsx"
import { useChatSession } from "./ChatSession.tsx"
import type { Conversation, Recorded } from "./turn.ts"
import { useSaveFirst } from "./useSaveFirst.ts"

interface Found {
  readonly turnKey: number
  readonly card: RecipeToolCard
  readonly saved: Option.Option<Recorded>
}

const findCard = (conversation: Conversation, cardId: ChatCardId): Option.Option<Found> => {
  for (const entry of conversation) {
    if (entry._tag !== "Agent") continue
    const shown = entry.turn.cards.find(({ id }) => id === cardId)
    if (shown !== undefined && (shown.card._tag === "Suggestion" || shown.card._tag === "Recipe")) {
      return Option.some({
        turnKey: entry.key,
        card: shown.card,
        saved: Option.fromUndefinedOr(entry.turn.saves.find((save) => save.cardId === cardId)?.recorded)
      })
    }
  }
  return Option.none()
}

const Page = ({ found, threadId, cardId }: { readonly found: Found } & SuggestionProps) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  const navigate = useNavigate()
  const { undo } = useChatSession()
  const { turnKey, card, saved } = found
  const { recipeId, withRecipe, busy, failed } = useSaveFirst(turnKey, cardId, card)
  const [chosen, setChosen] = useState<Option.Option<Servings>>(Option.none())
  const [planned, setPlanned] = useState<Option.Option<Planned>>(Option.none())
  const { content } = card
  const servings = Option.getOrElse(chosen, () => content.servings)
  const shown = scaleRecipe(content, servings)
  const isSaved = Option.isSome(recipeId)
  return (
    <>
      <RecipePage
        content={shown}
        counted={shown}
        writtenServings={content.servings}
        onServings={(value) => {
          setChosen(Option.some(Servings.make(value)))
        }}
        photo={Option.map(card.photo, toPhoto)}
        timerKey={`card:${cardId}`}
        back={{
          label: t.chat.title,
          run: () => {
            void navigate({ to: "/chat", search: { thread: threadId } })
          }
        }}
        actions={[
          {
            icon: Bookmark,
            label: isSaved ? words.savedShort : words.save,
            filled: isSaved,
            disabled: busy,
            // Once saved, the bookmark leads to the Recipe, where it can be edited.
            run: () => {
              if (Option.isNone(recipeId)) withRecipe(() => undefined)
              else void navigate({ to: "/recipes/$recipeId", params: { recipeId: recipeId.value } })
            }
          }
        ]}
        plan={{
          icon: CalendarDays,
          label: words.addToPlan,
          disabled: busy,
          run: () => {
            withRecipe((id) => {
              setPlanned(Option.some({ recipeId: id, title: content.title, servings }))
            })
          }
        }}
        cook={
          content.steps.length === 0
            ? Option.none()
            : Option.some(() => {
                withRecipe((id) => {
                  void navigate({
                    to: "/recipes/$recipeId/cook",
                    params: { recipeId: id },
                    search: { servings, lang: content.locale }
                  })
                })
              })
        }
        busy={busy}
        status={
          <>
            {failed ? (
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
          </>
        }
      />
      <AddToPlanSheet
        planned={planned}
        onClose={() => {
          setPlanned(Option.none())
        }}
      />
    </>
  )
}

export interface SuggestionProps {
  readonly threadId: ChatThreadId
  readonly cardId: ChatCardId
}

/** The full page of a Recipe the chef proposed, read from its chat, saved or not. */
export const SuggestionScreen = ({ threadId, cardId }: SuggestionProps) => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const session = useChatSession()
  const { open } = session
  useEffect(() => {
    open(threadId)
  }, [open, threadId])
  const found = session.threadId === threadId ? findCard(session.conversation, cardId) : Option.none()
  const back = () => {
    void navigate({ to: "/chat", search: { thread: threadId } })
  }
  if (Option.isSome(found)) return <Page found={found.value} threadId={threadId} cardId={cardId} />
  if (session.threadId !== threadId || session.history === "loading") {
    return (
      <div role="status" aria-label={t.loading} className="flex max-w-xl flex-col gap-4 p-4">
        <Skeleton className="aspect-[4/3] w-full rounded-sheet" />
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }
  return (
    <EmptyState
      icon={session.history === "failed" ? CloudOff : ChefHat}
      title={t.kitchen.cards.gone}
      hint=""
      action={
        <div className="flex flex-col gap-2">
          {session.history === "failed" ? (
            <Button variant="secondary" onClick={session.reload}>
              {t.tryAgain}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={back}>
            {t.chat.title}
          </Button>
        </div>
      }
    />
  )
}
