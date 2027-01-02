import { setRoom, type Room } from "@refood/ui"
import { useLayoutEffect, type RefObject } from "react"

/** Keeps `room` as high as the element, while it is `shown`, so that the layouts leave it free. */
export const useRoom = (element: RefObject<HTMLElement | null>, room: Room, shown: boolean): void => {
  useLayoutEffect(() => {
    const taker = element.current
    if (!shown || taker === null) return
    const take = () => {
      setRoom(room, taker.offsetHeight)
    }
    take()
    // Its sentence wraps differently in a narrower window, and in the other language.
    const sizes = new ResizeObserver(take)
    sizes.observe(taker)
    return () => {
      sizes.disconnect()
      setRoom(room, 0)
    }
  }, [element, room, shown])
}
