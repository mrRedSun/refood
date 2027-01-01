import type { ChatThreadId } from "@refood/domain"
import { scrollerOf } from "@refood/ui"
import { useRouter } from "@tanstack/react-router"
import { useEffect, useRef, type RefObject } from "react"
import { keptPlace, type Place, type Where } from "./place.ts"
import { chatSearch } from "./search.ts"

/** Marks the end of the conversation on the page, by which the chat's scroller is found. */
export const endMark = "data-chat-end"

const where = (location: { readonly pathname: string; readonly search: Record<string, unknown> }): Where => ({
  pathname: location.pathname,
  thread: chatSearch(location.search).thread
})

/**
 * The place kept for the way back to a chat. It lives with the conversation, above the screens, and
 * `thread` names the open one.
 */
export const usePlace = (thread: RefObject<ChatThreadId | undefined>): RefObject<Place | undefined> => {
  const router = useRouter()
  const place = useRef<Place | undefined>(undefined)
  useEffect(
    () =>
      // Before the screen changes, so the chat being left is still on the page.
      router.subscribe("onBeforeNavigate", ({ fromLocation, toLocation }) => {
        if (fromLocation === undefined) return
        place.current = keptPlace(place.current, where(fromLocation), where(toLocation), () => {
          const end = document.querySelector(`[${endMark}]`)
          return end === null || thread.current === undefined
            ? undefined
            : { thread: thread.current, top: scrollerOf(end).scrollTop }
        })
      }),
    [router, thread]
  )
  return place
}
