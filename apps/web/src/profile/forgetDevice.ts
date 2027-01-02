import { useCallback } from "react"
import { useChatSession } from "../features/chat/ChatSession.tsx"
import { useNotifications } from "../features/notifications/NotificationsContext.tsx"
import { forgetOfflineReads, forgetStoredMember } from "../offline/register.ts"
import { useSession } from "../session/Session.tsx"

/**
 * Leaves this device as if the Member had never used it, then shows the sign-in screen: for signing
 * out and for leaving the Household. Drafts, cooking, ticks waiting and what was kept offline go,
 * and notifications stop.
 */
export const useForgetDevice = (): (() => void) => {
  const { drafts } = useChatSession()
  const { forget: forgetNotifications } = useNotifications()
  const { markSignedOut } = useSession()
  return useCallback(() => {
    drafts.forget()
    forgetNotifications()
    forgetStoredMember(() => window.localStorage)
    void forgetOfflineReads(window.caches).then(markSignedOut)
  }, [drafts, forgetNotifications, markSignedOut])
}
