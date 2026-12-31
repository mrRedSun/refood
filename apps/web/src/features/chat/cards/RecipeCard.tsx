import {
  scaleRecipe,
  Servings,
  type ChatCardId,
  type RecipeContent,
  type RecipeId,
  type ToolCard
} from "@refood/domain"
import { Button, ChefHat, CookingPot, cx, Icon, Stepper } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { useId, useState } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { splitDuration } from "../../cooking/model/duration.ts"
import { toPhoto, type RecipePhoto } from "../../recipes/api/RecipeApi.ts"
import { Extras } from "../../recipes/parts/Extras.tsx"
import { IngredientList } from "../../recipes/parts/IngredientList.tsx"
import { MethodList } from "../../recipes/parts/Method.tsx"
import { useLinking } from "../../recipes/parts/useLinking.ts"
import { PhotoCreditStrip } from "../../recipes/views/shared.tsx"
import { UndoableCard } from "../../undo/UndoableCard.tsx"
import { useChatSession } from "../ChatSession.tsx"
import type { Recorded } from "../turn.ts"
import { AddToPlanSheet, type Planned } from "./AddToPlanSheet.tsx"

export type RecipeToolCard = Extract<ToolCard, { readonly _tag: "Suggestion" | "Recipe" }>

/** How many ingredients a closed card names. */
const namedIngredients = 5

type Saving = "idle" | "saving" | "failed"

/**
 * The photo's place, the same size with and without one, so a photo that arrives after the card moves
 * nothing.
 */
const CardPhoto = ({ photo }: { readonly photo: Option.Option<RecipePhoto> }) => (
  <div className="relative flex aspect-[16/9] w-full shrink-0 items-center justify-center bg-surface-muted text-text-muted @xl:aspect-auto @xl:min-h-60 @xl:w-64 @3xl:w-80">
    {Option.match(photo, {
      onNone: () => <Icon icon={CookingPot} size={40} />,
      onSome: (found) => (
        <>
          <img src={found.url} alt="" className="absolute inset-0 size-full object-cover" />
          <PhotoCreditStrip photo={found} />
        </>
      )
    })}
  </div>
)

const Facts = ({ content, servings }: { readonly content: RecipeContent; readonly servings: number }) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  const duration = (minutes: number) => {
    const { hours, minutes: rest } = splitDuration(minutes * 60)
    return t.kitchen.cooking.duration(hours, rest, 0)
  }
  const facts = [
    content.totalMinutes === undefined ? undefined : words.total(duration(content.totalMinutes)),
    content.prepMinutes === undefined ? undefined : words.handsOn(duration(content.prepMinutes)),
    t.kitchen.facts.servings(servings)
  ].filter((fact) => fact !== undefined)
  return (
    <ul className="flex flex-wrap gap-1.5">
      {facts.map((fact) => (
        <li key={fact} className="rounded-full bg-surface-muted px-2.5 py-1 text-footnote tabular-nums text-text">
          {fact}
        </li>
      ))}
    </ul>
  )
}

const MainIngredients = ({ content }: { readonly content: RecipeContent }) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  const names = content.ingredients.filter((ingredient) => ingredient.optional !== true).map(({ name }) => name)
  const rest = content.ingredients.length - Math.min(names.length, namedIngredients)
  return names.length === 0 ? null : (
    <p className="text-footnote break-words text-text-muted">
      <span className="sr-only">{words.mainIngredients}: </span>
      <span lang={content.locale}>{names.slice(0, namedIngredients).join(", ")}</span>
      {rest > 0 ? `, ${words.more(rest)}` : ""}
    </p>
  )
}

/**
 * A Recipe in the chat, suggested or saved: what it is at a glance, and opened in place with its
 * ingredients and method. The reply's text does not repeat it, so this card is where it is read.
 */
export const ChatRecipeCard = ({
  turnKey,
  cardId,
  card,
  saved
}: {
  readonly turnKey: number
  readonly cardId: ChatCardId
  readonly card: RecipeToolCard
  /** The checkpoint of a save made here, with where its Undo stands. */
  readonly saved: Option.Option<Recorded>
}) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  const navigate = useNavigate()
  const { saveSuggestion, undo } = useChatSession()
  const [saving, setSaving] = useState<Saving>("idle")
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<Option.Option<Servings>>(Option.none())
  const [planned, setPlanned] = useState<Option.Option<Planned>>(Option.none())
  const linking = useLinking()
  const bodyId = useId()
  const titleId = useId()
  const { content } = card
  const servings = Option.getOrElse(chosen, () => content.servings)
  const scaled = scaleRecipe(content, servings)
  const recipeId = card._tag === "Recipe" ? Option.some(card.recipeId) : card.savedAs
  const photo = Option.map(card.photo, toPhoto)

  /** Planning and cooking need a saved Recipe, so a suggestion is saved first, with its Undo. */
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
  const busy = saving === "saving"

  return (
    <article
      aria-labelledby={titleId}
      className={cx("@container relative min-w-0 self-start", open && "@4xl:col-span-full")}
    >
      <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-card">
        <div className="flex flex-col @xl:flex-row">
          <CardPhoto photo={photo} />
          <div className="flex min-w-0 flex-1 flex-col gap-2 p-4">
            <h3 id={titleId} lang={content.locale} className="text-title break-words text-text">
              {content.title}
            </h3>
            {content.description === undefined ? null : (
              <p lang={content.locale} className="line-clamp-2 text-callout text-text-muted">
                {content.description}
              </p>
            )}
            <Facts content={content} servings={servings} />
            <MainIngredients content={content} />
            <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
              {Option.match(recipeId, {
                onNone: () => (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      withRecipe(() => undefined)
                    }}
                  >
                    {t.chat.saveRecipe}
                  </Button>
                ),
                onSome: (id) => (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void navigate({ to: "/recipes/$recipeId", params: { recipeId: id } })
                    }}
                  >
                    {t.chat.openRecipe}
                  </Button>
                )
              })}
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  withRecipe((id) => {
                    setPlanned(Option.some({ recipeId: id, title: content.title, servings }))
                  })
                }}
              >
                {words.addToPlan}
              </Button>
              {content.steps.length === 0 ? null : (
                <Button
                  variant="secondary"
                  icon={ChefHat}
                  disabled={busy}
                  onClick={() => {
                    withRecipe((id) => {
                      void navigate({
                        to: "/recipes/$recipeId/cook",
                        params: { recipeId: id },
                        search: { servings, lang: content.locale }
                      })
                    })
                  }}
                >
                  {t.kitchen.recipe.cook}
                </Button>
              )}
              <Button
                variant="ghost"
                aria-expanded={open}
                aria-controls={bodyId}
                onClick={() => {
                  setOpen(!open)
                }}
              >
                {open ? words.hideRecipe : words.showRecipe}
              </Button>
            </div>
            {saving === "failed" ? (
              <p role="alert" className="text-footnote text-danger">
                {t.chat.saveFailed}
              </p>
            ) : null}
          </div>
        </div>
        {open ? (
          <div id={bodyId} className="flex flex-col gap-6 border-t border-border p-3 @xl:p-4">
            <div className="grid gap-6 @2xl:grid-cols-[minmax(15rem,2fr)_3fr]">
              <section className="flex min-w-0 flex-col gap-2 self-start">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="px-2 text-headline text-text">{t.kitchen.recipe.ingredients}</h4>
                  <Stepper
                    value={servings}
                    min={1}
                    max={100}
                    valueLabel={t.kitchen.facts.servings(servings)}
                    decreaseLabel={t.kitchen.recipe.fewer}
                    increaseLabel={t.kitchen.recipe.more}
                    onChange={(value) => {
                      setChosen(Option.some(Servings.make(value)))
                    }}
                  />
                </div>
                <IngredientList content={scaled} linking={linking} />
              </section>
              <section className="flex min-w-0 flex-col gap-2 border-t border-border pt-4 @2xl:border-t-0 @2xl:border-l @2xl:pt-0 @2xl:pl-4">
                <h4 className="px-2 text-headline text-text">{t.kitchen.recipe.method}</h4>
                <MethodList
                  content={scaled}
                  linking={linking}
                  timerKey={`card:${cardId}`}
                  writtenFor={servings === content.servings ? Option.none() : Option.some(content.servings)}
                />
              </section>
            </div>
            <Extras content={scaled} />
          </div>
        ) : null}
      </div>
      {Option.match(saved, {
        onNone: () => null,
        onSome: (recorded) => (
          <div className="pt-2">
            <UndoableCard
              title={t.chat.savedRecipe}
              changes={[{ kind: "added", text: content.title }]}
              state={recorded.undo}
              onUndo={() => {
                undo(turnKey, recorded.checkpointId)
              }}
            />
          </div>
        )
      })}
      <AddToPlanSheet
        planned={planned}
        onClose={() => {
          setPlanned(Option.none())
        }}
      />
    </article>
  )
}
