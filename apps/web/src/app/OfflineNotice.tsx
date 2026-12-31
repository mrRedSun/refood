import { CloudOff, Icon } from "@refood/ui"
import { useI18n } from "../i18n/I18n.tsx"
import { useOnline } from "./useOnline.ts"

/** Says so while the browser reports no network, above whatever screen is open. */
export const OfflineNotice = () => {
  const { t } = useI18n()
  const online = useOnline()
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
