// What the screens of a MealPrep show while there is none to show yet.
import { Button, CloudOff, CookingPot, RotateCcw, Skeleton } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { EmptyState } from "../../components/EmptyState.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { mealPrepsPath } from "./paths.ts"
import type { PrepError } from "./prepStore.ts"

export const Loading = () => {
  const { t } = useI18n()
  return (
    <div role="status" aria-label={t.loading} className="flex flex-col gap-4 px-5 py-8 md:px-8">
      <Skeleton className="h-10 w-2/3 rounded-control" />
      <Skeleton className="h-6 w-1/3 rounded-control" />
      <Skeleton className="h-64 w-full rounded-tall" />
    </div>
  )
}

export const LoadFailed = ({
  error,
  onRetry
}: {
  readonly error: Pick<PrepError, "_tag">
  readonly onRetry: () => void
}) => {
  const { t } = useI18n()
  const navigate = useNavigate()
  if (error._tag === "MealPrepNotFound") {
    return (
      <EmptyState
        icon={CookingPot}
        title={t.mealPrep.notFound}
        hint={t.mealPrep.notFoundHint}
        action={
          <Button
            variant="secondary"
            onClick={() => {
              void navigate({ to: mealPrepsPath, replace: true })
            }}
          >
            {t.mealPrep.title}
          </Button>
        }
      />
    )
  }
  const homeless = error._tag === "HouseholdRequired"
  return (
    <EmptyState
      icon={CloudOff}
      title={homeless ? t.plan.householdNeeded : t.mealPrep.failed}
      hint={homeless ? t.plan.emptyHint : t.signIn.failedHint}
      action={
        <Button variant="secondary" icon={RotateCcw} onClick={onRetry}>
          {t.tryAgain}
        </Button>
      }
    />
  )
}
