import { maxPhotosPerMessage } from "@refood/domain"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { preparePhoto } from "./photos.ts"
import type { ChatView } from "./useChatView.ts"

/** Adds chosen, pasted or dropped images to the open chat's draft, as many as a message takes. */
export const useAddPhotos = (view: ChatView) => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const { drafts } = view.session
  return (files: readonly File[]) => {
    const room = maxPhotosPerMessage - drafts.photos(view.draftKey).length
    if (files.length > room) notify(t.chat.photoLimit)
    for (const file of files.slice(0, Math.max(0, room))) {
      const key = drafts.newPhotoKey()
      drafts.setPhotos(view.draftKey, [...drafts.photos(view.draftKey), { _tag: "Preparing", key }])
      void run(preparePhoto(file, key)).then((exit) => {
        const outcome = outcomeOf(exit)
        drafts.settlePhoto(key, outcome._tag === "Ok" ? outcome.value : undefined)
        if (outcome._tag !== "Err") return
        const { error } = outcome
        notify(t.chat.photoUnopened[error._tag === "PhotoUnopened" ? error.problem : "unreadable"])
      })
    }
  }
}
