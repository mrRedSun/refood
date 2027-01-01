import type { KitchenNote } from "@refood/domain"
import { Button, IconButton, ListGroup, ListRow, NotebookPen, RotateCcw, Sheet, Skeleton, Trash2 } from "@refood/ui"
import { useState } from "react"
import { outcomeOf } from "../api/remote.ts"
import { useRun } from "../api/Run.tsx"
import { useRemote } from "../api/useRemote.ts"
import { calls, withApi } from "../api/WebApi.ts"
import { useNotices } from "../app/Notices.tsx"
import { useChangeNotice } from "../features/undo/useChangeNotice.ts"
import { useI18n } from "../i18n/I18n.tsx"
import { useSession } from "../session/Session.tsx"

/** Asks before a note is deleted, and closes once the api has answered for it. */
const DeleteNote = ({
  note,
  onClose,
  onChanged
}: {
  /** The note asked about; none while nothing is asked. */
  readonly note: KitchenNote | undefined
  readonly onClose: () => void
  /** Reads the list again. */
  readonly onChanged: () => void
}) => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const { markSignedOut } = useSession()
  const changeNotice = useChangeNotice()
  const [deleting, setDeleting] = useState(false)

  const remove = (asked: KitchenNote) => {
    setDeleting(true)
    void run(withApi((api) => api.removeKitchenNote(asked.id, asked.version))).then((exit) => {
      setDeleting(false)
      const outcome = outcomeOf(exit)
      switch (outcome._tag) {
        case "Ok":
          onClose()
          onChanged()
          changeNotice(t.profile.noteDeleted, outcome.value.checkpointId, onChanged)
          return
        case "Err":
          switch (outcome.error._tag) {
            case "KitchenNoteNotFound":
            case "RevisionConflict":
              onClose()
              onChanged()
              notify(t.profile.noteChanged)
              return
            case "SignInRequired":
              markSignedOut()
              return
            case "HouseholdRequired":
            case "ApiUnavailable":
            case "UnexpectedFailure":
              notify(t.profile.noteDeleteFailed)
              return
          }
          return
        case "Interrupted":
          return
      }
    })
  }

  return (
    <Sheet open={note !== undefined} onClose={onClose} title={t.profile.deleteNoteTitle} closeLabel={t.close}>
      <div className="flex flex-col gap-4">
        <p className="text-body wrap-anywhere text-text">{note?.text}</p>
        <p className="text-callout text-text-muted">{t.profile.deleteNoteHint}</p>
        <Button
          variant="danger"
          icon={Trash2}
          fullWidth
          disabled={deleting}
          onClick={() => {
            if (note !== undefined) remove(note)
          }}
        >
          {t.profile.deleteNoteConfirm}
        </Button>
      </div>
    </Sheet>
  )
}

/** The Household's KitchenNotes, newest first, each with a way to delete it. */
export const KitchenNotesSection = () => {
  const { t } = useI18n()
  const { state, reload } = useRemote(calls.kitchenNotes)
  const [asked, setAsked] = useState<KitchenNote | undefined>(undefined)

  const rows = () => {
    switch (state._tag) {
      case "Loading":
        return (
          <div role="status" className="flex min-h-14 items-center px-4 py-2">
            <span className="sr-only">{t.loading}</span>
            <Skeleton className="h-4 w-2/3" />
          </div>
        )
      case "Failed":
        return (
          <div className="flex flex-col items-start gap-3 px-4 py-4">
            <p className="text-callout text-text-muted">{t.profile.kitchenNotesFailed}</p>
            <Button variant="secondary" icon={RotateCcw} onClick={reload}>
              {t.tryAgain}
            </Button>
          </div>
        )
      case "Ready":
        return state.value.length === 0 ? (
          <ListRow icon={NotebookPen} title={t.profile.kitchenNotesEmpty} description={t.profile.kitchenNotesHint} />
        ) : (
          state.value.map((note) => (
            <ListRow
              key={note.id}
              title={note.text}
              className="wrap-anywhere"
              trailing={
                <IconButton
                  icon={Trash2}
                  label={t.profile.deleteNoteNamed(note.text)}
                  onClick={() => {
                    setAsked(note)
                  }}
                />
              }
            />
          ))
        )
    }
  }

  return (
    <>
      <ListGroup heading={t.profile.kitchenNotes}>{rows()}</ListGroup>
      <DeleteNote
        note={asked}
        onClose={() => {
          setAsked(undefined)
        }}
        onChanged={reload}
      />
    </>
  )
}
