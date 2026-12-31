import { Toast } from "@refood/ui"
import { createContext, use, useCallback, useMemo, useRef, useState, type ReactNode } from "react"

export interface NoticeAction {
  readonly label: string
  readonly run: () => void
}

export interface Notices {
  /** Shows a short notice at the bottom, in room of its own, with an action such as Undo when given one. */
  readonly notify: (message: string, action?: NoticeAction) => void
}

const NoticesContext = createContext<Notices>({ notify: () => undefined })

/** One toast for the whole app, so a notice outlives the view that raised it. */
export const NoticesProvider = ({ children }: { readonly children: ReactNode }) => {
  const [notice, setNotice] = useState<
    { readonly id: number; readonly message: string; readonly action: NoticeAction | undefined } | undefined
  >(undefined)
  const count = useRef(0)
  const notify = useCallback((message: string, action?: NoticeAction) => {
    // A fresh id restarts the toast, even for the same message twice in a row.
    count.current += 1
    setNotice({ id: count.current, message, action })
  }, [])
  const dismiss = useCallback(() => {
    setNotice(undefined)
  }, [])
  const value = useMemo(() => ({ notify }), [notify])
  return (
    <NoticesContext value={value}>
      {children}
      <Toast
        // At the bottom, in the room the layouts leave for it (styles.css), so it covers no control. On a
        // desktop it lines up with the screen's right edge.
        className="bottom-(--notice-bottom) lg:justify-items-end lg:px-3"
        open={notice !== undefined}
        id={notice?.id ?? 0}
        message={notice?.message ?? ""}
        onDismiss={dismiss}
        {...(notice?.action === undefined ? {} : { actionLabel: notice.action.label, onAction: notice.action.run })}
      />
    </NoticesContext>
  )
}

export const useNotices = (): Notices => use(NoticesContext)
