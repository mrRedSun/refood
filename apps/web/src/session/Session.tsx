import type { SignedInMember } from "@refood/domain"
import { createContext, use, useMemo, useState, type ReactNode } from "react"
import { useRemote } from "../api/useRemote.ts"
import { calls } from "../api/WebApi.ts"
import { sessionView, type SessionView } from "./session.ts"

export interface Session {
  readonly view: SessionView
  /** Asks the api again, for the Try again button of an unreachable api. */
  readonly retry: () => void
  /** Shows the sign-in screen: after `signOut` succeeded, or once a call finds the session expired. */
  readonly markSignedOut: () => void
}

const SessionContext = createContext<Session>({
  view: { _tag: "Checking" },
  retry: () => undefined,
  markSignedOut: () => undefined
})

/** Loads the signed-in Member once, for every view below. */
export const SessionProvider = ({ children }: { readonly children: ReactNode }) => {
  const me = useRemote(calls.me)
  const [signedOutHere, setSignedOutHere] = useState(false)
  const { state, reload } = me
  const value = useMemo<Session>(
    () => ({
      view: sessionView(state, signedOutHere),
      retry: reload,
      markSignedOut: () => {
        setSignedOutHere(true)
      }
    }),
    [state, signedOutHere, reload]
  )
  return <SessionContext value={value}>{children}</SessionContext>
}

export const useSession = (): Session => use(SessionContext)

/** The signed-in Member, for views that render only inside the signed-in app. */
export const useMember = (): SignedInMember | undefined => {
  const { view } = useSession()
  return view._tag === "SignedIn" ? view.member : undefined
}
