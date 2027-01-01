import type { MemberId, SilpoStatusView } from "@refood/domain"
import { Button, ListGroup, ListRow, RotateCcw, ShoppingBasket, Skeleton, Toggle } from "@refood/ui"
import { useState } from "react"
import { useCall } from "../../api/useCall.ts"
import { useRemote } from "../../api/useRemote.ts"
import { calls, withApi } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { ConnectButton } from "./ConnectButton.tsx"
import { silpoLink, type SilpoLink, silpoFailureText } from "./model.ts"

const returnTo = "/profile"

const useStatusLine = (link: SilpoLink): string => {
  const { t } = useI18n()
  switch (link._tag) {
    case "NotConfigured":
      return t.silpo.notConfigured
    case "NotConnected":
      return link.householdCart ? t.silpo.householdCart : t.silpo.notConnected
    case "Reauthorize":
      return t.silpo.reauthorize
    case "Connected":
      return t.silpo.connected
  }
}

const Connection = ({
  link,
  onStatus,
  onReload
}: {
  readonly link: SilpoLink
  readonly onStatus: (status: SilpoStatusView) => void
  readonly onReload: () => void
}) => {
  const { locale, t } = useI18n()
  const call = useCall()
  const { notify } = useNotices()
  const [working, setWorking] = useState(false)
  const line = useStatusLine(link)

  const share = (shared: boolean) => {
    if (working) return
    setWorking(true)
    void call(withApi((api) => api.silpoShare(shared))).then((outcome) => {
      setWorking(false)
      if (outcome._tag === "Ok") onStatus(outcome.value)
      else if (outcome._tag === "Err") {
        notify(
          outcome.error._tag === "SilpoSharedConflict"
            ? t.silpo.sharedConflict
            : silpoFailureText(outcome.error, locale, t.silpo.refoodUnreachable)
        )
        onReload()
      }
    })
  }

  const disconnect = () => {
    setWorking(true)
    void call(withApi((api) => api.silpoDisconnect)).then((outcome) => {
      setWorking(false)
      if (outcome._tag === "Ok") notify(t.silpo.disconnected)
      else if (outcome._tag === "Err") notify(silpoFailureText(outcome.error, locale, t.silpo.refoodUnreachable))
      onReload()
    })
  }

  const actions = () => {
    switch (link._tag) {
      case "NotConfigured":
        return null
      case "NotConnected":
        return (
          <div className="px-4 py-3">
            <ConnectButton returnTo={returnTo} label={t.silpo.connect} />
          </div>
        )
      case "Reauthorize":
        return (
          <div className="flex flex-col gap-2 px-4 py-3">
            <ConnectButton returnTo={returnTo} label={t.silpo.reconnect} />
            <Button variant="ghost" fullWidth disabled={working} onClick={disconnect}>
              {t.silpo.disconnect}
            </Button>
          </div>
        )
      case "Connected":
        return (
          <>
            <ListRow
              title={t.silpo.share}
              description={link.otherShares && !link.shared ? t.silpo.sharedConflict : t.silpo.shareHint}
              trailing={<Toggle checked={link.shared} label={t.silpo.share} onChange={share} />}
            />
            <div className="px-4 py-2">
              <Button variant="ghost" fullWidth disabled={working} onClick={disconnect}>
                {t.silpo.disconnect}
              </Button>
            </div>
          </>
        )
    }
  }

  return (
    <>
      <ListRow icon={ShoppingBasket} title={t.profile.silpo} description={line} />
      {actions()}
    </>
  )
}

/** Silpo in Profile: the connection, sharing its cart with the Household, and disconnecting. */
export const SilpoSection = ({ me }: { readonly me: MemberId }) => {
  const { t } = useI18n()
  const { state, reload, replace } = useRemote(calls.silpoStatus)

  const body = () => {
    switch (state._tag) {
      case "Loading":
        return (
          <div role="status" aria-label={t.loading} className="px-4 py-3">
            <Skeleton className="h-8 w-full rounded-md" />
          </div>
        )
      case "Failed":
        return state.error._tag === "HouseholdRequired" ? (
          <ListRow icon={ShoppingBasket} title={t.profile.silpo} description={t.silpo.householdNeeded} />
        ) : (
          <div role="alert" className="flex flex-col items-center gap-2 px-4 py-3">
            <p className="text-callout text-danger">{t.silpo.statusFailed}</p>
            <Button variant="secondary" icon={RotateCcw} onClick={reload}>
              {t.tryAgain}
            </Button>
          </div>
        )
      case "Ready":
        return <Connection link={silpoLink(state.value, me)} onStatus={replace} onReload={reload} />
    }
  }

  return <ListGroup heading={t.silpo.heading}>{body()}</ListGroup>
}
