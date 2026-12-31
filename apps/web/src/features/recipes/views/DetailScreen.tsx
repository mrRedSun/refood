import { type Locale, type RecipeId, type Servings } from "@refood/domain"
import { ArrowLeft, Button, CloudOff, IconButton, RotateCcw, Skeleton, TopBar } from "@refood/ui"
import { useMemo } from "react"
import { useRemote } from "../../../api/useRemote.ts"
import { useLayout } from "../../../app/layout.tsx"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { DesktopScreen, Toolbar } from "../../../components/Toolbar.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { recipeCalls } from "../api/RecipeApi.ts"
import { DetailDesktop } from "./DetailDesktop.tsx"
import { DetailPhone } from "./DetailPhone.tsx"
import { failureText } from "./shared.tsx"
import { useDetail, type DetailProps } from "./useDetail.ts"

export interface DetailScreenProps {
  readonly id: RecipeId
  readonly onBack: () => void
  /** Called when Undo has brought a deleted Recipe back. */
  readonly onRestored: () => void
  readonly onCook: (servings: Servings, language: Locale) => void
}

const Loaded = (props: DetailProps) => {
  const detail = useDetail(props)
  return useLayout() === "desktop" ? <DetailDesktop detail={detail} /> : <DetailPhone detail={detail} />
}

export const DetailScreen = ({ id, onBack, onRestored, onCook }: DetailScreenProps) => {
  const { t } = useI18n()
  const desktop = useLayout() === "desktop"
  const query = useMemo(() => recipeCalls.get(id), [id])
  const { state, reload, replace } = useRemote(query)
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
                <Button variant="ghost" icon={ArrowLeft} onClick={onBack}>
                  {t.recipes.title}
                </Button>
              }
            />
          }
        >
          {empty}
        </DesktopScreen>
      ) : (
        <div>
          <TopBar leading={<IconButton icon={ArrowLeft} label={t.kitchen.recipe.back} onClick={onBack} />} />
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
          onBack={onBack}
          onRestored={onRestored}
          onCook={onCook}
        />
      )
  }
}
