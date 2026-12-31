import { Toast, Undo2 } from "@refood/ui"
import { createContext, use, useCallback, useMemo, useRef, useState, type ReactNode } from "react"

export interface NoticeAction {
  readonly label: string
  readonly onAction: () => void
}

export interface Notices {
  /** Shows a short notice above the tab bar, with Undo when `undo` is given. */
  readonly notify: (message: string, undo?: NoticeAction) => void
}

const NoticesContext = createContext<Notices>({ notify: () => undefined })

/** One toast for the whole app, so a notice outlives the view that raised it. */
export const NoticesProvider = ({ children }: { readonly children: ReactNode }) => {
  const [notice, setNotice] = useState<
    { readonly id: number; readonly message: string; readonly undo: NoticeAction | undefined } | undefined
  >(undefined)
  const count = useRef(0)
  const notify = useCallback((message: string, undo?: NoticeAction) => {
    // A fresh id restarts the toast, even for the same message twice in a row.
    count.current += 1
    setNotice({ id: count.current, message, undo })
  }, [])
  const dismiss = useCallback(() => {
    setNotice(undefined)
  }, [])
  const value = useMemo(() => ({ notify }), [notify])
  return (
    <NoticesContext value={value}>
      {children}
      <Toast
        className="bottom-[calc(4.5rem+env(safe-area-inset-bottom))]"
        open={notice !== undefined}
        id={notice?.id ?? 0}
        message={notice?.message ?? ""}
        onDismiss={dismiss}
        {...(notice?.undo === undefined
          ? {}
          : { actionLabel: notice.undo.label, onAction: notice.undo.onAction, actionIcon: Undo2, duration: 8000 })}
      />
    </NoticesContext>
  )
}

export const useNotices = (): Notices => use(NoticesContext)
