import { useEffect, useRef } from "react"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChangeNotice } from "../undo/useChangeNotice.ts"
import { changesText } from "./model/words.ts"
import { usePantryStore } from "./PantryStore.tsx"

/** Says what each write to the Pantry came to, with Undo, whichever screen is open by then. */
export const PantryReports = () => {
  const { t, locale } = useI18n()
  const { state, refresh } = usePantryStore()
  const { notify } = useNotices()
  const changed = useChangeNotice()
  const said = useRef(0)
  useEffect(() => {
    if (state.report === undefined || state.report.id === said.current) return
    said.current = state.report.id
    const { report } = state.report
    switch (report._tag) {
      case "Changed":
        changed(changesText({ locale, t }, report.changed), report.checkpointId, refresh)
        return
      case "Refused":
        notify(report.reason === "full" ? t.pantry.full : t.pantry.refused[report.reason])
        return
      case "Gone":
        notify(t.pantry.gone(report.name))
        return
    }
  }, [state.report, changed, notify, refresh, locale, t])
  return null
}
