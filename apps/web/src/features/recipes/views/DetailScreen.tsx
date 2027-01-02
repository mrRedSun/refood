import { scaleRecipe, type Locale, type RecipeId, type Servings } from "@refood/domain"
import {
  ArrowLeft,
  Button,
  CalendarDays,
  CloudOff,
  IconButton,
  RotateCcw,
  Skeleton,
  TopBar,
  useLatest
} from "@refood/ui"
import { Equal, Option } from "effect"
import { useEffect, useMemo } from "react"
import { outcomeOf } from "../../../api/remote.ts"
import { useRun } from "../../../api/Run.tsx"
import { useLookForPhotos } from "../../../api/useLookForPhotos.ts"
import { useRemote } from "../../../api/useRemote.ts"
import { useLayout } from "../../../app/layout.tsx"
import { useKept, type Preview } from "../../../app/transitions/kept.tsx"
import { useHeldPress } from "../../../app/transitions/useHeldPress.ts"
import { useSettled } from "../../../app/transitions/useSettled.ts"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { DesktopScreen, Toolbar } from "../../../components/Toolbar.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useUnderway } from "../../cooking/Kitchen.tsx"
import { recipeCalls } from "../api/RecipeApi.ts"
import { RecipePage } from "./RecipePage.tsx"
import { SavedRecipe } from "./SavedRecipe.tsx"
import { failureText } from "./shared.tsx"
import { useDetail, type DetailProps } from "./useDetail.ts"

export interface DetailScreenProps {
  readonly id: RecipeId
  /** Leaves for the library. */
  readonly onBack: () => void
  /** Present where a chat card or the plan opened this Recipe: the page's way back then leads there. */
  readonly openedFrom?: DetailProps["back"]
  /** The servings to open at, where something other than the Recipe decides them. */
  readonly servings: Option.Option<Servings>
  /** Called when Undo has brought a deleted Recipe back. */
  readonly onRestored: () => void
  readonly onCook: (servings: Servings, language: Locale) => void
}

/** The Recipe on screen, read again while it has no photo, so a late one takes the colour's place. */
const Loaded = (props: DetailProps) => {
  const { recipe, onRecipe } = props
  const run = useRun()
  const shown = useLatest({ recipe, onRecipe })
  // Opening a Recipe without a photo asks for one, once per Recipe opened; the page does not wait.
  useEffect(() => {
    if (Option.isSome(shown.current.recipe.photo)) return
    void run(recipeCalls.lookForPhoto(recipe.id)).then((exit) => {
      const outcome = outcomeOf(exit)
      const now = shown.current
      // Only the photo is news here, as below.
      if (
        outcome._tag === "Ok" &&
        Option.isSome(outcome.value) &&
        Option.isNone(now.recipe.photo) &&
        Equal.equals(outcome.value.value.content, now.recipe.content)
      ) {
        now.onRecipe(outcome.value.value)
      }
    })
  }, [recipe.id, run, shown])
  useLookForPhotos(Option.isNone(recipe.photo) ? recipe.id : "", () => {
    void run(recipeCalls.get(recipe.id)).then((exit) => {
      const outcome = outcomeOf(exit)
      // Only the photo is news here: a text changed meanwhile must not slip under an open editor.
      if (
        outcome._tag === "Ok" &&
        Option.isSome(outcome.value.photo) &&
        Equal.equals(outcome.value.content, recipe.content)
      ) {
        onRecipe(outcome.value)
      }
    })
  })
  const kept = useKept()
  useEffect(() => {
    kept?.previews.set(recipe.id, { content: recipe.content, photo: recipe.photo })
  }, [kept, recipe])
  return <SavedRecipe detail={useDetail(props)} />
}

/** The page as far as it is known before the Recipe is read; nothing on it can be changed yet. */
const Previewed = ({
  preview: { content, photo },
  servings,
  back,
  onCook,
  underway,
  onPress
}: {
  /** A pointer went down on the page, which must then stay until its click. */
  readonly onPress: () => void
  /** Given as on the saved page, so the buttons say and do the same while it loads. */
  readonly underway: ReturnType<typeof useUnderway>
  readonly preview: Preview
  readonly servings: DetailScreenProps["servings"]
  readonly back: DetailProps["back"]
  readonly onCook: DetailScreenProps["onCook"]
}) => {
  const { t } = useI18n()
  const nothing = () => undefined
  const chosen = Option.getOrElse(servings, () => content.servings)
  const shown = scaleRecipe(content, chosen)
  const cook = () => {
    onCook(chosen, content.locale)
  }
  return (
    <div aria-busy="true" className="h-full" onPointerDown={onPress}>
      <p role="status" className="sr-only">
        {t.loading}
      </p>
      <RecipePage
        content={shown}
        written={content}
        onServings={nothing}
        photo={photo}
        timerKey="preview"
        back={back}
        actions={[]}
        // The place the saved page keeps for its translation status, so nothing moves when it takes over.
        status={<div />}
        plan={{ icon: CalendarDays, label: t.kitchen.cards.addToPlan, run: nothing }}
        {...Option.match(underway, {
          onNone: () => ({}),
          onSome: ({ startOver }) => ({
            startOver: () => {
              startOver()
              cook()
            }
          })
        })}
        cook={content.steps.length === 0 ? Option.none() : Option.some(cook)}
      />
    </div>
  )
}

export const DetailScreen = ({ id, servings, onBack, openedFrom, onRestored, onCook }: DetailScreenProps) => {
  const underway = useUnderway(id)
  const { t } = useI18n()
  const desktop = useLayout() === "desktop"
  const query = useMemo(() => recipeCalls.get(id), [id])
  const { state, reload, replace } = useRemote(query)
  const preview = useKept()?.previews.get(id)
  const settled = useSettled()
  const [held, hold] = useHeldPress()
  const back = openedFrom ?? { label: desktop ? t.recipes.title : t.kitchen.recipe.back, run: onBack }
  // What is already known stays up while it is being carried onto the screen.
  if (preview !== undefined && state._tag !== "Failed" && (state._tag === "Loading" || !settled || held)) {
    return (
      <Previewed preview={preview} servings={servings} back={back} onCook={onCook} underway={underway} onPress={hold} />
    )
  }
  switch (state._tag) {
    case "Loading":
      return (
        <div role="status" aria-label={t.loading} className="flex max-w-xl flex-col gap-4 p-4">
          <Skeleton className="aspect-[4/3] w-full rounded-xl" />
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-24 w-full" />
        </div>
      )
    case "Failed": {
      const empty = (
        <EmptyState
          icon={CloudOff}
          title={t.kitchen.library.failedTitle}
          hint={failureText(t, state.error)}
          action={
            <Button variant="secondary" icon={RotateCcw} onClick={reload}>
              {t.tryAgain}
            </Button>
          }
        />
      )
      return desktop ? (
        <DesktopScreen
          toolbar={
            <Toolbar
              leading={
                <Button variant="ghost" icon={ArrowLeft} onClick={back.run}>
                  {back.label}
                </Button>
              }
            />
          }
        >
          {empty}
        </DesktopScreen>
      ) : (
        <div>
          <TopBar leading={<IconButton icon={ArrowLeft} label={back.label} onClick={back.run} />} />
          {empty}
        </div>
      )
    }
    case "Ready":
      return (
        <Loaded
          recipe={state.value}
          onRecipe={replace}
          onReload={reload}
          servings={servings}
          onBack={onBack}
          back={back}
          onRestored={onRestored}
          onCook={onCook}
        />
      )
  }
}
