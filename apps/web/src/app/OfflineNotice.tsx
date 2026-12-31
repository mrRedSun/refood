import { CloudOff, Icon } from "@refood/ui"
import { useSyncExternalStore } from "react"
import { useI18n } from "../i18n/I18n.tsx"

const subscribe = (changed: () => void) => {
  window.addEventListener("online", changed)
  window.addEventListener("offline", changed)
  return () => {
    window.removeEventListener("online", changed)
    window.removeEventListener("offline", changed)
  }
}

/** Says so while the browser reports no network, above whatever screen is open. */
export const OfflineNotice = () => {
  const { t } = useI18n()
  const online = useSyncExternalStore(subscribe, () => navigator.onLine)
  return (
    <div role="status">
      {online ? null : (
        <p className="flex items-center gap-2 bg-surface-muted px-4 py-2 text-footnote text-text">
          <Icon icon={CloudOff} size={16} className="shrink-0" />
          <span>{t.offline}</span>
        </p>
      )}
    </div>
  )
}
