import { whatsNewFor, type ReleaseNoteId, type WhatsNewChange } from "@refood/domain"
import { useRouterState } from "@tanstack/react-router"
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { useRemote } from "../../api/useRemote.ts"
import { calls } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { whatsNewPath } from "../../app/tabs.ts"
import { useQuietMoment } from "../../app/useQuietMoment.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChatSession } from "../chat/ChatSession.tsx"
import { useRunningBuild } from "./BuildContext.tsx"
import { isNewerBuild } from "./build.ts"

// The list and the dialog are a chunk of their own, read only when there is a mark to hold them to.
const loadTelling = () => Promise.all([import("./notes.ts"), import("./WhatsNewDialog.tsx")])
type Telling = Awaited<ReturnType<typeof loadTelling>>

export interface WhatsNew {
  /** The switch in Profile; none until the Member's settings are read. */
  readonly tell: boolean | undefined
  readonly setTell: (tell: boolean) => void
  /** The Member has the list in front of them, so nothing up to `newest` is news any more. */
  readonly seen: (newest: ReleaseNoteId) => void
  /** A newer build than this page's is live, and the Member wants to hear of it. */
  readonly updateReady: boolean
  /** Puts the update notice away until the page is loaded again. */
  readonly putOff: () => void
  /** This visit has, or may still have, something to say. Nothing else offers itself meanwhile. */
  readonly holdsTheFloor: boolean
}

const WhatsNewContext = createContext<WhatsNew>({
  tell: undefined,
  setTell: () => undefined,
  seen: () => undefined,
  updateReady: false,
  putOff: () => undefined,
  holdsTheFloor: false
})

export const useWhatsNew = (): WhatsNew => use(WhatsNewContext)

/** Whether a newer build is live, asked each time the page comes back to the foreground. */
const useNewerBuild = (wanted: boolean): boolean => {
  const run = useRun()
  const { id } = useRunningBuild()
  const [newer, setNewer] = useState(false)

  useEffect(() => {
    if (!wanted || newer || id === "") return
    const controller = new AbortController()
    let asking = false
    const ask = () => {
      if (document.visibilityState !== "visible" || asking) return
      asking = true
      void run(calls.appPage, { signal: controller.signal }).then((exit) => {
        asking = false
        // A check that fails says nothing; the next return asks again.
        const outcome = outcomeOf(exit)
        if (!controller.signal.aborted && outcome._tag === "Ok") setNewer(isNewerBuild(id, outcome.value))
      })
    }
    document.addEventListener("visibilitychange", ask)
    return () => {
      controller.abort()
      document.removeEventListener("visibilitychange", ask)
    }
  }, [run, id, wanted, newer])

  return newer
}

/**
 * Tells a Member, once and at a quiet moment, what changed since they last looked; and notices that a
 * newer build is live. It is above every screen of the signed-in app.
 */
export const WhatsNewProvider = ({ children }: { readonly children: ReactNode }) => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const { streaming } = useChatSession()
  const quiet = useQuietMoment(streaming)
  const onThePage = useRouterState({ select: (state) => state.location.pathname === whatsNewPath })
  const { state } = useRemote(calls.whatsNew)

  // What this visit changed, over what was read.
  const [changed, setChanged] = useState<boolean | undefined>(undefined)
  const settings = state._tag === "Ready" ? state.value : undefined
  const tell = changed ?? settings?.tell

  const [telling, setTelling] = useState<Telling | "unavailable" | undefined>(undefined)
  const wanted = settings?.tell === true
  useEffect(() => {
    if (!wanted) return
    let current = true
    loadTelling().then(
      (loaded) => {
        if (current) setTelling(loaded)
      },
      // A chunk that will not load, as after a deploy: the next visit tells.
      () => {
        if (current) setTelling("unavailable")
      }
    )
    return () => {
      current = false
    }
  }, [wanted])

  const notes = telling === undefined || telling === "unavailable" ? undefined : telling[0].releaseNotes
  const plan = useMemo(
    () => (notes === undefined || settings === undefined ? undefined : whatsNewFor(notes, settings.since)),
    [notes, settings]
  )

  const save = useCallback(
    (change: WhatsNewChange) => run(calls.changeWhatsNew(change)).then((exit) => outcomeOf(exit)._tag === "Ok"),
    [run]
  )

  // Read once this visit: the dialog closed, or the page opened.
  const [read, setRead] = useState(false)
  const seen = useCallback(
    (newest: ReleaseNoteId) => {
      setRead(true)
      // A mark that is not saved is asked again next visit, never again in this one.
      void save({ seen: newest })
    },
    [save]
  )

  // A new Member's mark, and one the list no longer holds, move without a word.
  const silent = plan?._tag === "MarkSilently" && tell === true ? plan.id : undefined
  useEffect(() => {
    if (silent !== undefined) void save({ seen: silent })
  }, [silent, save])

  const waiting = plan?._tag === "Tell" && tell === true && !read ? plan : undefined

  // Once it is up, it stays up whatever the moment turns into: it is itself an open dialog.
  const [opened, setOpened] = useState<{ readonly open: boolean; readonly news: typeof waiting }>({
    open: false,
    news: undefined
  })
  if (waiting !== undefined && opened.news === undefined && quiet && !onThePage) {
    setOpened({ open: true, news: waiting })
  }
  const close = () => {
    setOpened((before) => ({ ...before, open: false }))
    if (opened.news !== undefined) seen(opened.news.newest)
  }

  const setTell = useCallback(
    (next: boolean) => {
      const before = tell
      setChanged(next)
      // Switching it back on starts from now, not from the backlog.
      setRead(true)
      const saving = next
        ? loadTelling().then(([{ releaseNotes }]) => {
            const newest = releaseNotes[0]?.id
            return save({ tell: true, ...(newest === undefined ? {} : { seen: newest }) })
          })
        : save({ tell: false })
      void saving
        .catch(() => false)
        .then((saved) => {
          if (saved) return
          setChanged(before)
          notify(t.whatsNew.notSaved)
        })
    },
    [tell, save, notify, t]
  )

  const newer = useNewerBuild(tell === true)
  const [putAway, setPutAway] = useState(false)
  const putOff = useCallback(() => {
    setPutAway(true)
  }, [])
  const updateReady = newer && tell === true && !putAway

  const unread = state._tag === "Loading" || (wanted && (telling === undefined || waiting !== undefined))
  const holdsTheFloor = unread || opened.news !== undefined || newer

  const value = useMemo<WhatsNew>(
    () => ({ tell, setTell, seen, updateReady, putOff, holdsTheFloor }),
    [tell, setTell, seen, updateReady, putOff, holdsTheFloor]
  )

  return (
    <WhatsNewContext value={value}>
      {children}
      {telling === undefined || telling === "unavailable" || opened.news === undefined
        ? null
        : telling[1].whatsNewDialog({ open: opened.open, news: opened.news, onClose: close })}
    </WhatsNewContext>
  )
}
