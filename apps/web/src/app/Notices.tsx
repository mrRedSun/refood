import { Toast } from "@refood/ui"
import { createContext, use, useCallback, useMemo, useRef, useState, type ReactNode } from "react"

export interface Notices {
  /** Shows a short notice above the tab bar. */
  readonly notify: (message: string) => void
}

const NoticesContext = createContext<Notices>({ notify: () => undefined })

/** One toast for the whole app, so a notice outlives the view that raised it. */
export const NoticesProvider = ({ children }: { readonly children: ReactNode }) => {
  const [notice, setNotice] = useState<{ readonly id: number; readonly message: string } | undefined>(undefined)
  const count = useRef(0)
  const notify = useCallback((message: string) => {
    // A fresh id restarts the toast, even for the same message twice in a row.
    count.current += 1
    setNotice({ id: count.current, message })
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
      />
    </NoticesContext>
  )
}

export const useNotices = (): Notices => use(NoticesContext)
