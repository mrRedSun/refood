import { type Locale, type RecipeId, type Servings } from "@refood/domain"
import { Button, CloudOff } from "@refood/ui"
import { Option } from "effect"
import { useLayoutEffect, useMemo, useState } from "react"
import type { Week } from "../../../api/planApi.ts"
import { useRemote } from "../../../api/useRemote.ts"
import { useLayout } from "../../../app/layout.tsx"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { recipeCalls, type RecipeRecord } from "../../recipes/api/RecipeApi.ts"
import { useTranslation } from "../../recipes/useTranslation.ts"
import { failureText } from "../../recipes/views/shared.tsx"
import { useCooked, useKitchen, useUnderway } from "../Kitchen.tsx"
import { admit, type Dish, type InProgress } from "../model/kitchen.ts"
import { BusyCooking } from "./BusyCooking.tsx"
import { CookingDesktop } from "./CookingDesktop.tsx"
import { CookingPhone } from "./CookingPhone.tsx"
import { cueOf } from "../model/session.ts"
import { useCooking, type CookingProps } from "./useCooking.ts"

export interface CookingScreenProps {
  readonly id: RecipeId
  readonly servings: Option.Option<Servings>
  readonly language: Locale
  /** The planned week this cooking was opened from. */
  readonly plan: Option.Option<Week>
  /** Leaves the screen. */
  readonly onExit: () => void
  /** Goes to the cooking of another dish, which is still in progress. */
  readonly onResume: (dish: Dish) => void
}

const Cooking = (props: CookingProps) => {
  const cooking = useCooking(props)
  return useLayout() === "desktop" ? <CookingDesktop cooking={cooking} /> : <CookingPhone cooking={cooking} />
}

type StationProps = Omit<CookingScreenProps, "id" | "language"> & {
  readonly recipe: RecipeRecord
  readonly content: CookingProps["content"]
}

/** Takes the Recipe up as the cooking in progress, unless another one would be lost by it. */
const Station = ({ recipe, content, servings, plan, onExit, onResume }: StationProps) => {
  const { store, now } = useKitchen()
  const current = useCooked()
  const initialServings = Option.getOrElse(servings, () => recipe.content.servings)
  const week = Option.getOrUndefined(plan)
  const dish = useMemo(
    (): Dish => ({
      recipeId: recipe.id,
      revisionId: recipe.revisionId,
      title: content.title,
      locale: content.locale,
      cues: content.steps.map(cueOf),
      initialServings,
      plan: Option.fromUndefinedOr(week)
    }),
    [recipe.id, recipe.revisionId, content, initialServings, week]
  )
  const busy = admit(current, recipe.id) === "busy"
  useLayoutEffect(() => {
    if (!busy) store.dispatch({ _tag: "Opened", dish, now: now() })
  }, [busy, dish, store, now])

  // Kept after it is ended, so the screen stays as it was while it is being left.
  const [held, setHeld] = useState<Option.Option<InProgress>>(Option.none())
  const own = Option.filter(current, (cooking) => cooking.dish.recipeId === recipe.id)
  if (Option.isSome(own) && Option.getOrUndefined(held) !== own.value) setHeld(own)

  if (busy && Option.isSome(current)) {
    const other = current.value
    return (
      <BusyCooking
        other={other}
        onResume={() => {
          onResume(other.dish)
        }}
        onReplace={() => {
          store.dispatch({ _tag: "Ended", recipeId: other.dish.recipeId })
        }}
        onBack={onExit}
      />
    )
  }
  return Option.match(held, {
    onNone: () => null,
    onSome: (cooking) => <Cooking recipe={recipe} content={content} dish={dish} cooking={cooking} onExit={onExit} />
  })
}

const Loaded = ({ language, ...props }: Omit<StationProps, "content"> & { readonly language: Locale }) => {
  const translation = useTranslation(props.recipe, language)
  return <Station {...props} content={translation._tag === "Translated" ? translation.content : props.recipe.content} />
}

/** Guided Cooking Mode: the whole screen, one step at a time, with the screen kept on. */
export const CookingScreen = ({ id, ...props }: CookingScreenProps) => {
  const { t } = useI18n()
  const query = useMemo(() => recipeCalls.get(id), [id])
  const { state, reload } = useRemote(query)
  const underway = useUnderway(id)
  switch (state._tag) {
    case "Loading":
      return (
        <div role="status" className="flex h-dvh items-center justify-center text-text-muted">
          {t.loading}
        </div>
      )
    case "Failed":
      return (
        <EmptyState
          icon={CloudOff}
          title={t.kitchen.library.failedTitle}
          hint={failureText(t, state.error)}
          action={
            <div className="flex flex-col gap-2">
              <Button variant="secondary" onClick={reload}>
                {t.tryAgain}
              </Button>
              <Button variant="ghost" onClick={props.onExit}>
                {t.kitchen.cooking.back}
              </Button>
              {/* A Recipe that is gone must not leave its pill behind. */}
              {Option.match(underway, {
                onNone: () => null,
                onSome: ({ startOver }) => (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      startOver()
                      props.onExit()
                    }}
                  >
                    {t.kitchen.cooking.end}
                  </Button>
                )
              })}
            </div>
          }
        />
      )
    case "Ready":
      return <Loaded {...props} recipe={state.value} />
  }
}
