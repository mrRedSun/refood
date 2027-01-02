import { type KitchenNoteView, type MemberId, type MemberProfile } from "@refood/domain"
import { DateTime } from "effect"
import {
  Button,
  Check,
  IconButton,
  ListGroup,
  ListRow,
  NotebookPen,
  PenLine,
  Plus,
  RotateCcw,
  Sheet,
  Skeleton,
  Trash2
} from "@refood/ui"
import { useState } from "react"
import { outcomeOf } from "../api/remote.ts"
import { useRun } from "../api/Run.tsx"
import { useRemote } from "../api/useRemote.ts"
import { calls, withApi } from "../api/WebApi.ts"
import { useNotices } from "../app/Notices.tsx"
import { useChangeNotice } from "../features/undo/useChangeNotice.ts"
import { useI18n } from "../i18n/I18n.tsx"
import { formatDate } from "../i18n/plural.ts"
import { useSession } from "../session/Session.tsx"

/** The longest note, as stored. */
const maxNoteLength = 500

/** Asks before a note is deleted, and closes once the api has answered for it. */
const DeleteNote = ({
  note,
  onClose,
  onChanged
}: {
  /** The note asked about; none while nothing is asked. */
  readonly note: KitchenNoteView | undefined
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

  const remove = (asked: KitchenNoteView) => {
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

/** What the editor is open for: a new note, or one to change. */
type Editing = { readonly _tag: "Add" } | { readonly _tag: "Edit"; readonly note: KitchenNoteView }

/** Writes a new note or changes one, and closes once the api has answered for it. */
const EditNote = ({
  editing,
  onClose,
  onChanged
}: {
  /** None while the editor is closed. */
  readonly editing: Editing | undefined
  readonly onClose: () => void
  /** Reads the list again. */
  readonly onChanged: () => void
}) => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const { markSignedOut } = useSession()
  const changeNotice = useChangeNotice()
  const [text, setText] = useState("")
  const [opened, setOpened] = useState<Editing | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  // The text starts from the note each time the editor opens for another one.
  if (editing !== opened) {
    setOpened(editing)
    setText(editing?._tag === "Edit" ? editing.note.text : "")
  }
  const written = text.trim()
  const unchanged = editing?._tag === "Edit" && written === editing.note.text

  const save = (asked: Editing) => {
    setSaving(true)
    const call =
      asked._tag === "Add"
        ? withApi((api) => api.addKitchenNote(written))
        : withApi((api) => api.editKitchenNote(asked.note.id, asked.note.version, written))
    void run(call).then((exit) => {
      setSaving(false)
      const outcome = outcomeOf(exit)
      switch (outcome._tag) {
        case "Ok":
          onClose()
          onChanged()
          changeNotice(
            asked._tag === "Add" ? t.profile.noteAdded : t.profile.noteEdited,
            outcome.value.checkpointId,
            onChanged
          )
          return
        case "Err":
          switch (outcome.error._tag) {
            case "KitchenNoteNotFound":
            case "RevisionConflict":
              // Someone changed it meanwhile: their version is shown, and nothing is overwritten.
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
              notify(t.profile.noteSaveFailed)
              return
          }
          return
        case "Interrupted":
          return
      }
    })
  }

  return (
    <Sheet
      open={editing !== undefined}
      onClose={onClose}
      title={editing?._tag === "Edit" ? t.profile.editNoteTitle : t.profile.addNoteTitle}
      closeLabel={t.close}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (editing !== undefined && written !== "" && !unchanged && !saving) save(editing)
        }}
      >
        <label className="flex flex-col gap-1.5 text-footnote font-medium text-text-muted">
          {t.profile.noteLabel}
          <textarea
            rows={4}
            maxLength={maxNoteLength}
            className="rounded-md bg-surface-muted px-4 py-3 text-body text-text placeholder:text-text-muted"
            placeholder={t.profile.notePlaceholder}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
            }}
          />
        </label>
        <p className="text-callout text-text-muted">{t.profile.noteEditHint}</p>
        <Button type="submit" icon={Check} fullWidth disabled={written === "" || unchanged || saving}>
          {t.profile.saveNote}
        </Button>
      </form>
    </Sheet>
  )
}

/**
 * The Household's KitchenNotes, newest first, each with who added it and when. A Member adds,
 * changes and deletes them here, each with Undo.
 */
export const KitchenNotesSection = ({
  members,
  me,
  heading = true
}: {
  /** The Household's Members, to name who added each note. */
  readonly members: readonly MemberProfile[]
  readonly me: MemberId
  /** Whether the group names itself; not on its own page, whose title does. */
  readonly heading?: boolean
}) => {
  const { t, locale } = useI18n()
  const { state, reload } = useRemote(calls.kitchenNotes)
  const [asked, setAsked] = useState<KitchenNoteView | undefined>(undefined)
  const [editing, setEditing] = useState<Editing | undefined>(undefined)

  /** Who added a note and when, in words. */
  const added = (note: KitchenNoteView): string => {
    const date = formatDate(locale, DateTime.toDateUtc(note.addedAt))
    if (note.authorId === me) return t.profile.noteAddedByYou(date)
    const author = members.find((member) => member.id === note.authorId)
    return author === undefined ? t.profile.noteAddedOn(date) : t.profile.noteAddedBy(author.displayName, date)
  }

  const addRow = (
    <ListRow
      key="add"
      icon={Plus}
      title={t.profile.addNote}
      onPress={() => {
        setEditing({ _tag: "Add" })
      }}
    />
  )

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
        return [
          ...(state.value.length === 0
            ? [
                <ListRow
                  key="empty"
                  icon={NotebookPen}
                  title={t.profile.kitchenNotesEmpty}
                  description={t.profile.kitchenNotesHint}
                />
              ]
            : state.value.map((note) => (
                <ListRow
                  key={note.id}
                  title={note.text}
                  description={added(note)}
                  className="wrap-anywhere"
                  trailing={
                    <span className="flex shrink-0 gap-2">
                      <IconButton
                        icon={PenLine}
                        label={t.profile.editNoteNamed(note.text)}
                        onClick={() => {
                          setEditing({ _tag: "Edit", note })
                        }}
                      />
                      <IconButton
                        icon={Trash2}
                        label={t.profile.deleteNoteNamed(note.text)}
                        onClick={() => {
                          setAsked(note)
                        }}
                      />
                    </span>
                  }
                />
              ))),
          addRow
        ]
    }
  }

  return (
    <>
      <ListGroup {...(heading ? { heading: t.profile.kitchenNotes } : {})}>{rows()}</ListGroup>
      <DeleteNote
        note={asked}
        onClose={() => {
          setAsked(undefined)
        }}
        onChanged={reload}
      />
      <EditNote
        editing={editing}
        onClose={() => {
          setEditing(undefined)
        }}
        onChanged={reload}
      />
    </>
  )
}
