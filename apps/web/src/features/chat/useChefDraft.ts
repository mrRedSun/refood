import { useNavigate } from "@tanstack/react-router"
import { useCallback } from "react"
import { useChatSession } from "./ChatSession.tsx"
import { returnedToDraft } from "./drafts.ts"

/**
 * Opens the chat with a message for the chef. It is written into the field and not sent: the Member
 * reads it, adds their wishes and sends it.
 */
export const useChefDraft = (): ((message: string) => void) => {
  const navigate = useNavigate()
  const { drafts } = useChatSession()
  return useCallback(
    (message) => {
      drafts.write("new", returnedToDraft(drafts.read("new"), message))
      void navigate({ to: "/chat" })
    },
    [drafts, navigate]
  )
}
