import { Bell, Button, Icon } from "@refood/ui"
import { useEffect } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChatSession } from "../chat/ChatSession.tsx"
import { useNotifications } from "./NotificationsContext.tsx"

/** The one offer of notifications, at the end of the chat, once the answer that was left is there. */
export const NotificationsOffer = () => {
  const { t } = useI18n()
  const { offered, markOffered, turn, decline } = useNotifications()
  const { streaming, history } = useChatSession()
  const shown = offered && !streaming && history === "ready"
  useEffect(() => {
    if (shown) markOffered()
  }, [shown, markOffered])
  if (!shown) return null
  return (
    <section
      aria-label={t.notifications.title}
      className="flex max-w-lg flex-col gap-3 rounded-tall border border-border bg-surface p-4 shadow-card"
    >
      <p className="flex items-start gap-3 text-callout text-text">
        <span className="mt-0.5 shrink-0 text-text-muted">
          <Icon icon={Bell} size={18} />
        </span>
        {t.notifications.offer}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            turn(true)
          }}
        >
          {t.notifications.accept}
        </Button>
        <Button variant="ghost" onClick={decline}>
          {t.notifications.later}
        </Button>
      </div>
    </section>
  )
}
