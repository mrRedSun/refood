import { Button, Icon, IconButton, RotateCcw, X } from "@refood/ui"
import { useQuietMoment } from "../../app/useQuietMoment.ts"
import { BottomCard } from "../../components/BottomCard.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChatSession } from "../chat/ChatSession.tsx"
import { useRunningBuild } from "./BuildContext.tsx"
import { useWhatsNew } from "./WhatsNewContext.tsx"

/** Whether to say it now: never over a reply a reload would cut, nor while someone is busy. */
const useUpdateNotice = () => {
  const { streaming } = useChatSession()
  const quiet = useQuietMoment(streaming)
  const { updateReady, putOff } = useWhatsNew()
  const { reload } = useRunningBuild()
  return { shown: updateReady && quiet, putOff, reload }
}

const Line = ({ reload, putOff }: { readonly reload: () => void; readonly putOff: () => void }) => {
  const { t } = useI18n()
  return (
    <div className="flex items-center gap-2">
      <Icon icon={RotateCcw} size={18} className="shrink-0 text-text-muted" />
      <p className="min-w-0 flex-1 text-callout text-text">{t.whatsNew.updated}</p>
      <Button onClick={reload}>{t.whatsNew.reload}</Button>
      <IconButton icon={X} label={t.close} onClick={putOff} />
    </div>
  )
}

/** On a phone: a card above the tab bar. */
export const UpdateCard = () => {
  const { t } = useI18n()
  const { shown, putOff, reload } = useUpdateNotice()
  return (
    <BottomCard shown={shown} label={t.whatsNew.updated}>
      <Line reload={reload} putOff={putOff} />
    </BottomCard>
  )
}

/** On a desktop: a line at the top of the screen, which covers nothing. */
export const UpdateBar = () => {
  const { shown, putOff, reload } = useUpdateNotice()
  return (
    <div role="status">
      {shown ? (
        <div className="border-b border-border bg-surface-muted py-1 pr-2 pl-5">
          <Line reload={reload} putOff={putOff} />
        </div>
      ) : null}
    </div>
  )
}
