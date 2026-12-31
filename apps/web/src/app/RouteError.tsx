import { Button, CloudOff, RotateCcw } from "@refood/ui"
import { EmptyState } from "../components/EmptyState.tsx"
import { useI18n } from "../i18n/I18n.tsx"

/**
 * What a route shows when its chunk cannot be fetched or its view throws. It reloads the whole app,
 * which also picks up the new chunks after a deployment replaced them.
 */
export const RouteError = () => {
  const { t } = useI18n()
  return (
    <div role="alert">
      <EmptyState
        icon={CloudOff}
        title={t.routeError.title}
        hint={t.routeError.hint}
        action={
          <Button
            variant="secondary"
            icon={RotateCcw}
            onClick={() => {
              window.location.reload()
            }}
          >
            {t.routeError.reload}
          </Button>
        }
      />
    </div>
  )
}
