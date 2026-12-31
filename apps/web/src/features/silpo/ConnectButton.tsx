import { Button, type ButtonProps } from "@refood/ui"
import { useState } from "react"
import { useCall } from "../../api/useCall.ts"
import { withApi } from "../../api/WebApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"

export interface ConnectButtonProps {
  /** The path of this app to come back to. */
  readonly returnTo: string
  readonly label: string
  readonly variant?: ButtonProps["variant"]
}

type Connecting = "idle" | "leaving" | "notConfigured" | "unreachable"

/** Sends the Member to Silpo to sign in, in this window, so the answer comes back to the app. */
export const ConnectButton = ({ returnTo, label, variant = "secondary" }: ConnectButtonProps) => {
  const { t } = useI18n()
  const call = useCall()
  const [state, setState] = useState<Connecting>("idle")
  const connect = () => {
    setState("leaving")
    void call(withApi((api) => api.silpoConnect(returnTo))).then((outcome) => {
      if (outcome._tag === "Ok") window.location.assign(outcome.value.href)
      else if (outcome._tag === "Err") {
        setState(outcome.error._tag === "SilpoNotConfigured" ? "notConfigured" : "unreachable")
      }
    })
  }
  return (
    <div className="flex flex-col gap-2">
      <Button variant={variant} fullWidth disabled={state === "leaving"} onClick={connect}>
        {label}
      </Button>
      {state === "notConfigured" ? <p className="text-footnote text-text-muted">{t.silpo.notConfigured}</p> : null}
      {state === "unreachable" ? (
        <p role="alert" className="text-footnote text-danger">
          {t.silpo.unreachable}
        </p>
      ) : null}
    </div>
  )
}
