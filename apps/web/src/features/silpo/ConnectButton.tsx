import { Button, type ButtonProps } from "@refood/ui"
import { useState } from "react"
import { useCall } from "../../api/useCall.ts"
import { withApi } from "../../api/WebApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { silpoFailureText } from "./model.ts"

export interface ConnectButtonProps {
  /** The path of this app to come back to. */
  readonly returnTo: string
  readonly label: string
  readonly variant?: ButtonProps["variant"]
}

type Connecting =
  { readonly _tag: "Idle" | "Leaving" | "NotConfigured" } | { readonly _tag: "Failed"; readonly message: string }

/** Sends the Member to Silpo to sign in, in this window, so the answer comes back to the app. */
export const ConnectButton = ({ returnTo, label, variant = "secondary" }: ConnectButtonProps) => {
  const { locale, t } = useI18n()
  const call = useCall()
  const [state, setState] = useState<Connecting>({ _tag: "Idle" })
  const connect = () => {
    setState({ _tag: "Leaving" })
    void call(withApi((api) => api.silpoConnect(returnTo))).then((outcome) => {
      if (outcome._tag === "Ok") window.location.assign(outcome.value.href)
      else if (outcome._tag === "Err") {
        setState(
          outcome.error._tag === "SilpoNotConfigured"
            ? { _tag: "NotConfigured" }
            : { _tag: "Failed", message: silpoFailureText(outcome.error, locale, t.silpo.refoodUnreachable) }
        )
      }
    })
  }
  return (
    <div className="flex flex-col gap-2">
      <Button variant={variant} fullWidth disabled={state._tag === "Leaving"} onClick={connect}>
        {label}
      </Button>
      {state._tag === "NotConfigured" ? <p className="text-footnote text-text-muted">{t.silpo.notConfigured}</p> : null}
      {state._tag === "Failed" ? (
        <p role="alert" className="text-footnote text-danger">
          {state.message}
        </p>
      ) : null}
    </div>
  )
}
