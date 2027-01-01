import type { ChatThreadId } from "@refood/domain"
import { Button, Sheet, Trash2 } from "@refood/ui"
import { useState } from "react"
import { useI18n } from "../../i18n/I18n.tsx"

/** Asks before a chat is deleted, since nothing brings it back. */
export const DeleteChat = ({
  chat,
  onDelete,
  onClose
}: {
  /** The chat asked about; none while nothing is asked. */
  readonly chat: ChatThreadId | undefined
  readonly onDelete: (id: ChatThreadId) => Promise<void>
  readonly onClose: () => void
}) => {
  const { t } = useI18n()
  const [deleting, setDeleting] = useState(false)
  return (
    <Sheet open={chat !== undefined} onClose={onClose} title={t.chat.deleteChatTitle} closeLabel={t.close}>
      <div className="flex flex-col gap-4">
        <p className="text-callout text-text-muted">{t.chat.deleteChatHint}</p>
        <Button
          variant="danger"
          icon={Trash2}
          fullWidth
          disabled={deleting}
          onClick={() => {
            if (chat === undefined) return
            setDeleting(true)
            void onDelete(chat).then(() => {
              setDeleting(false)
              onClose()
            })
          }}
        >
          {t.chat.deleteChatConfirm}
        </Button>
      </div>
    </Sheet>
  )
}
