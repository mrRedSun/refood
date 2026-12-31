import { useLayout } from "../../app/layout.tsx"
import { ChatDesktop } from "./ChatDesktop.tsx"
import { ChatPhone } from "./ChatPhone.tsx"
import { useChatView } from "./useChatView.ts"

export const ChatScreen = () => {
  const view = useChatView()
  return useLayout() === "desktop" ? <ChatDesktop view={view} /> : <ChatPhone view={view} />
}
