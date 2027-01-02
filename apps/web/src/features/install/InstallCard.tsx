import { Button } from "@refood/ui"
import { useMediaQuery } from "../../app/layout.tsx"
import { useQuietMoment } from "../../app/useQuietMoment.ts"
import { BottomCard } from "../../components/BottomCard.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChatSession } from "../chat/ChatSession.tsx"
import { useNotifications } from "../notifications/NotificationsContext.tsx"
import { useWhatsNew } from "../whatsNew/WhatsNewContext.tsx"
import { useInstall } from "./InstallContext.tsx"

/**
 * The one offer to install, above the tab bar of a phone. It waits for a quiet moment, and for
 * another visit when this one has something to say about an update, or offers notifications.
 */
export const InstallCard = () => {
  const { t } = useI18n()
  const { offer, install, later } = useInstall()
  const { streaming } = useChatSession()
  const quiet = useQuietMoment(streaming)
  const { holdsTheFloor } = useWhatsNew()
  const { offered } = useNotifications()
  const touch = useMediaQuery("(pointer: coarse)")
  const shown = offer._tag === "Available" && offer.card && touch && quiet && !holdsTheFloor && !offered

  return (
    <BottomCard shown={shown} label={t.install.title}>
      <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
        <img src="/icon.svg" alt="" className="size-11 rounded-control border border-border" />
        <p className="self-center text-callout text-text">{t.install.offer}</p>
        <div className="col-start-2 flex flex-wrap gap-2">
          <Button onClick={install}>{t.install.accept}</Button>
          <Button variant="ghost" onClick={later}>
            {t.install.later}
          </Button>
        </div>
      </div>
    </BottomCard>
  )
}
