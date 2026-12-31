import { Toast } from "@refood/ui"
import { createContext, use, useCallback, useMemo, useRef, useState, type ReactNode } from "react"

export interface NoticeAction {
  readonly label: string
  readonly run: () => void
}

export interface Notices {
  /** Shows a short notice below the top bar, with an action such as Undo when given one. */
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
        // Below the top bar or toolbar, so it never covers the composer, the tab bar or a screen's bottom action.
        className="top-[calc(env(safe-area-inset-top)+4rem)] lg:left-16 lg:justify-end xl:left-60"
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
