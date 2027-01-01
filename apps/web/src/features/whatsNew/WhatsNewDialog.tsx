import { Button, Sheet } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { whatsNewPath } from "../../app/tabs.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { byKind, NoteGroup } from "./NoteGroups.tsx"
import type { ReleaseNote } from "./notes.ts"

export interface WhatsNewDialogProps {
  readonly open: boolean
  readonly news: { readonly notes: readonly ReleaseNote[]; readonly more: boolean }
  /** Closing it in any way. */
  readonly onClose: () => void
}

const WhatsNewDialog = ({ open, news, onClose }: WhatsNewDialogProps) => {
  const { t } = useI18n()
  const navigate = useNavigate()
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t.whatsNew.title}
      closeLabel={t.close}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={onClose}>{t.whatsNew.done}</Button>
          {news.more ? (
            <Button
              variant="ghost"
              onClick={() => {
                onClose()
                void navigate({ to: whatsNewPath })
              }}
            >
              {t.whatsNew.all}
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="flex flex-col gap-5 pt-1">
        {byKind(news.notes).map((group) => (
          <NoteGroup key={group.kind} heading="h3" {...group} />
        ))}
      </div>
    </Sheet>
  )
}

/** For the provider, which holds this chunk as a value once it has arrived. */
export const whatsNewDialog = (props: WhatsNewDialogProps) => <WhatsNewDialog {...props} />
