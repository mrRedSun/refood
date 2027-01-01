// Where a chat was left for a Recipe opened from it, which is where the way back returns to. Any other
// arrival at a chat is at its newest message. Pure.
import type { ChatThreadId } from "@refood/domain"
import { hasOwnDock, isImmersive, tabPaths } from "../../app/tabs.ts"

export interface Place {
  readonly thread: ChatThreadId
  readonly top: number
}

/** A screen as far as this rule reads it: its path, and the chat its URL names. */
export interface Where {
  readonly pathname: string
  readonly thread: string | undefined
}

/** The place still kept after a move from `from` to `to`. `here` reads the one being left. */
export const keptPlace = (
  kept: Place | undefined,
  from: Where,
  to: Where,
  here: () => Place | undefined
): Place | undefined => {
  const leavingChat = from.pathname === tabPaths.chat
  if (leavingChat && hasOwnDock(to.pathname)) return here()
  // A chat chosen from within a chat, or another tab: a bare /chat only finds the one that was open.
  if (leavingChat && from.thread !== undefined) return undefined
  const onTheWay = hasOwnDock(to.pathname) || isImmersive(to.pathname) || to.pathname === tabPaths.chat
  return onTheWay ? kept : undefined
}
