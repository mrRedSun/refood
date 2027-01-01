import { outageText } from "@refood/domain"
import { Check, Icon, IconButton, TriangleAlert, X } from "@refood/ui"
import { useRouter } from "@tanstack/react-router"
import { Option } from "effect"
import { useEffect, useState } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { readSilpoReturn } from "./model.ts"

/**
 * Says how connecting Silpo ended, once the browser is back from there. The note leaves the address
 * at once, so a reload or a shared link does not repeat it.
 */
export const SilpoReturnNotice = () => {
  const { locale, t } = useI18n()
  const router = useRouter()
  const [result, setResult] = useState(() => readSilpoReturn(router.history.location.href))

  useEffect(() => {
    Option.map(readSilpoReturn(router.history.location.href), ({ rest }) => {
      router.history.replace(rest)
    })
  }, [router])

  return Option.match(result, {
    onNone: () => null,
    onSome: ({ cause, result: outcome }) => (
      <div role="status" className="mx-4 mt-2 flex items-center gap-2 nest-control-1 bg-surface-muted pl-4 text-text">
        <Icon icon={outcome === "connected" ? Check : TriangleAlert} size={18} className="shrink-0" />
        <p className="flex-1 py-2 text-callout">
          {Option.match(cause, {
            onNone: () => t.silpo.returned[outcome],
            onSome: (why) => outageText("silpo", why, locale)
          })}
        </p>
        <IconButton
          icon={X}
          label={t.close}
          onClick={() => {
            setResult(Option.none())
          }}
        />
      </div>
    )
  })
}
