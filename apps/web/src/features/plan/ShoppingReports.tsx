import { useEffect, useRef } from "react"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useShoppingStore } from "./ShoppingListStore.tsx"

/** Says so when ticks made offline could not be saved, whichever screen is open then. */
export const ShoppingReports = () => {
  const { t } = useI18n()
  const { lostTicks } = useShoppingStore()
  const { notify } = useNotices()
  const said = useRef(lostTicks)
  useEffect(() => {
    if (lostTicks === said.current) return
    said.current = lostTicks
    notify(t.shopping.offlineTicksLost)
  }, [lostTicks, notify, t])
  return null
}
