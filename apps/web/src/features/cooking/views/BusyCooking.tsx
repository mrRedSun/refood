import { Button, ChefHat } from "@refood/ui"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { InProgress } from "../model/kitchen.ts"

/** Another Recipe is still being cooked: nothing of it is lost without the cook saying so. */
export const BusyCooking = ({
  other,
  onResume,
  onReplace,
  onBack
}: {
  readonly other: InProgress
  readonly onResume: () => void
  readonly onReplace: () => void
  readonly onBack: () => void
}) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  return (
    <div className="canvas flex min-h-dvh items-center justify-center">
      <EmptyState
        icon={ChefHat}
        title={words.busyTitle(other.dish.title)}
        hint={words.busyHint(other.session.step + 1, other.session.stepCount)}
        action={
          <div className="flex flex-col gap-2">
            <Button size="lg" onClick={onResume}>
              {words.busyBack}
            </Button>
            <Button size="lg" variant="secondary" onClick={onReplace}>
              {words.busyEnd}
            </Button>
            <Button variant="ghost" onClick={onBack}>
              {words.back}
            </Button>
          </div>
        }
      />
    </div>
  )
}
