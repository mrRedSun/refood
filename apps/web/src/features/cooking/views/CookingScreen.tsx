import { type Locale, type RecipeId, type Servings } from "@refood/domain"
import { Button, CloudOff } from "@refood/ui"
import { Option } from "effect"
import { useMemo } from "react"
import { useRemote } from "../../../api/useRemote.ts"
import { useLayout } from "../../../app/layout.tsx"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { recipeCalls, type RecipeRecord } from "../../recipes/api/RecipeApi.ts"
import { useTranslation } from "../../recipes/useTranslation.ts"
import { failureText } from "../../recipes/views/shared.tsx"
import { createChime, type Chime } from "../chime.ts"
import { CookingDesktop } from "./CookingDesktop.tsx"
import { CookingPhone } from "./CookingPhone.tsx"
import { useCooking, type CookingProps } from "./useCooking.ts"

export interface CookingScreenProps {
  readonly id: RecipeId
  readonly servings: Option.Option<Servings>
  readonly language: Locale
  readonly onExit: () => void
  /** The clock; tests pass a fake one. */
  readonly now?: () => number
  readonly chime?: () => Chime
}

const systemNow = (): number => Date.now()

const Cooking = (props: CookingProps) => {
  const cooking = useCooking(props)
  return useLayout() === "desktop" ? <CookingDesktop cooking={cooking} /> : <CookingPhone cooking={cooking} />
}

const Loaded = ({
  recipe,
  language,
  servings,
  ...rest
}: {
  readonly recipe: RecipeRecord
  readonly language: Locale
  readonly servings: Option.Option<Servings>
  readonly onExit: () => void
  readonly now: () => number
  readonly chime: () => Chime
}) => {
  const translation = useTranslation(recipe, language)
  return (
    <Cooking
      {...rest}
      recipe={recipe}
      content={translation._tag === "Translated" ? translation.content : recipe.content}
      initialServings={Option.getOrElse(servings, () => recipe.content.servings)}
    />
  )
}

/** Guided Cooking Mode: the whole screen, one step at a time, with the screen kept on. */
export const CookingScreen = ({ id, now = systemNow, chime = createChime, ...props }: CookingScreenProps) => {
  const { t } = useI18n()
  const query = useMemo(() => recipeCalls.get(id), [id])
  const { state, reload } = useRemote(query)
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
                {t.kitchen.cooking.exit}
              </Button>
            </div>
          }
        />
      )
    case "Ready":
      return <Loaded {...props} recipe={state.value} now={now} chime={chime} />
  }
}
