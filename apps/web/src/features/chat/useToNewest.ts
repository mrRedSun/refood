// Where the chat's view is: it opens at the newest message, says when the end is far, and moves there
// and keeps there. Nothing here reads the layout or changes state as the page scrolls: two
// IntersectionObservers say when a threshold is crossed.
import type { ChatThreadId } from "@refood/domain"
import { scrollerOf, usePrefersReducedMotion } from "@refood/ui"
import { useRouter } from "@tanstack/react-router"
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { tabPaths } from "../../app/tabs.ts"
import type { Place } from "./place.ts"
import { grewOverEnd, remaining, scrollsBack, travelDistance, watchMargins } from "./scrolling.ts"

/** What the view does about the end of the conversation. */
type Motion =
  | { readonly _tag: "Still" }
  | { readonly _tag: "Travelling"; readonly frame: number }
  /** It stays at the end as the conversation grows, until the Member scrolls back. */
  | { readonly _tag: "Following" }
  /** Back where the chat was left, and held there until the Member moves. */
  | { readonly _tag: "Holding"; readonly top: number }

const still: Motion = { _tag: "Still" }

const endOf = (box: Element): number => box.scrollHeight - box.clientHeight

/** A document's own scrolling is heard on the window. */
const eventsOf = (box: Element): Window | Element => (box === document.scrollingElement ? window : box)

/** Reports whether `mark` is within `margin` pixels below the scroller's bottom edge, on each change. */
const watcher = (
  box: Element,
  mark: Element,
  margin: number,
  report: (inView: boolean) => void
): IntersectionObserver => {
  const observer = new IntersectionObserver(
    (found) => {
      const last = found.at(-1)
      if (last !== undefined) report(last.isIntersecting)
    },
    { root: box === document.scrollingElement ? null : box, rootMargin: `0px 0px ${String(margin)}px 0px` }
  )
  observer.observe(mark)
  return observer
}

/** Puts the view where its motion says it belongs, if it says. */
const pin = (mark: Element, motion: Motion): void => {
  const box = scrollerOf(mark)
  if (motion._tag === "Following") box.scrollTop = box.scrollHeight
  else if (motion._tag === "Holding") box.scrollTop = motion.top
}

export interface ToNewest {
  /** Whether the button belongs on the screen. */
  readonly shown: boolean
  readonly go: () => void
}

/** What of the chat decides where its view goes. */
export interface Conversation {
  /** False while a chat loads or has nothing in it. */
  readonly ready: boolean
  /** How many messages: a new one is the Member's own, which the view is then taken to. */
  readonly entries: number
  /** A reply is being written, which the view does not keep up with unasked. */
  readonly writing: boolean
  readonly thread: ChatThreadId | undefined
  readonly place: RefObject<Place | undefined>
}

/** `end` is the mark just after the conversation and `dock` the composer's holder under it. */
export const useToNewest = (
  end: RefObject<HTMLElement | null>,
  dock: RefObject<HTMLElement | null>,
  { ready, entries, writing, thread, place }: Conversation
): ToNewest => {
  const router = useRouter()
  const [away, setAway] = useState(false)
  const motion = useRef<Motion>(still)
  const touching = useRef(false)
  const reduced = usePrefersReducedMotion()

  const stop = useCallback(() => {
    if (motion.current._tag === "Travelling") window.cancelAnimationFrame(motion.current.frame)
    motion.current = still
  }, [])

  // Before the arrival below, which a chat's first messages would otherwise end at once.
  useLayoutEffect(stop, [stop, entries])

  /** The chat has just been opened or come back to: the place it was left, or its newest message. */
  const arrive = useEffectEvent(() => {
    const mark = end.current
    if (mark === null) return
    stop()
    touching.current = false
    const kept = place.current
    motion.current =
      kept !== undefined && kept.thread === thread ? { _tag: "Holding", top: kept.top } : { _tag: "Following" }
    pin(mark, motion.current)
    if (writing && motion.current._tag === "Following") motion.current = still
  })

  // Before the first paint, so the top is never seen. The router then puts the window at its top, and
  // says so when it has: the chat is placed again.
  useLayoutEffect(() => {
    if (!ready) return
    arrive()
    const unsubscribe = router.subscribe("onRendered", ({ toLocation }) => {
      if (toLocation.pathname === tabPaths.chat) arrive()
    })
    return () => {
      unsubscribe()
      stop()
    }
  }, [ready, router, stop])

  useEffect(() => {
    const mark = end.current
    const holder = dock.current
    if (!ready || mark === null || holder === null) return
    const box = scrollerOf(mark)
    let observers: readonly IntersectionObserver[] = []
    const watch = () => {
      for (const observer of observers) observer.disconnect()
      const stickyAt = Number.parseFloat(getComputedStyle(holder).bottom) || 0
      const margins = watchMargins(box.clientHeight, holder.offsetHeight + stickyAt)
      observers = [
        watcher(box, mark, margins.show, (inView) => {
          if (!inView) setAway(true)
        }),
        watcher(box, mark, margins.hide, (inView) => {
          if (inView) setAway(false)
        })
      ]
    }
    watch()

    let held = holder.offsetHeight
    const sizes = new ResizeObserver((changed) => {
      const grown = holder.offsetHeight - held
      held = holder.offsetHeight
      if (changed.some((change) => change.target === holder)) watch()
      if (touching.current) return
      if (grewOverEnd(box.scrollTop, endOf(box), grown)) box.scrollTop = box.scrollHeight
      // Only the conversation is kept up with. The composer alone growing leaves a reader who is
      // higher up where they are, even while following, since not every way of scrolling is heard.
      if (changed.some((change) => change.target !== holder)) pin(mark, motion.current)
    })
    sizes.observe(holder)
    const conversation = mark.previousElementSibling
    if (conversation !== null) sizes.observe(conversation)
    window.addEventListener("resize", watch)
    return () => {
      for (const observer of observers) observer.disconnect()
      sizes.disconnect()
      window.removeEventListener("resize", watch)
    }
  }, [end, dock, ready])

  useEffect(() => {
    const mark = end.current
    if (!ready || mark === null) return
    const box = scrollerOf(mark)
    const events = eventsOf(box)
    const listening = new AbortController()
    const passive = { passive: true, signal: listening.signal }
    let finger = 0
    // Following only ends on the way back; a movement, or a place held, ends at any touch.
    const interrupt = (back: boolean) => {
      if (back || motion.current._tag === "Travelling" || motion.current._tag === "Holding") stop()
    }
    events.addEventListener(
      "wheel",
      (event) => {
        interrupt(event instanceof WheelEvent && event.deltaY < 0)
      },
      passive
    )
    events.addEventListener(
      "touchstart",
      (event) => {
        touching.current = true
        finger = event instanceof TouchEvent ? (event.touches[0]?.clientY ?? 0) : 0
        interrupt(false)
      },
      passive
    )
    events.addEventListener(
      "touchmove",
      (event) => {
        // A finger going down the screen brings back what is above.
        if (event instanceof TouchEvent && (event.touches[0]?.clientY ?? 0) > finger + 4) stop()
      },
      passive
    )
    for (const type of ["touchend", "touchcancel"]) {
      events.addEventListener(
        type,
        () => {
          touching.current = false
        },
        passive
      )
    }
    events.addEventListener(
      "pointerdown",
      (event) => {
        // A press on the scroller itself is a press on its scrollbar.
        interrupt(event.target === box || event.target === document.documentElement)
      },
      passive
    )
    // Opening something in the conversation makes it grow, which is not the reply to keep up with.
    events.addEventListener(
      "click",
      (event) => {
        if (event.target instanceof Node && mark.previousElementSibling?.contains(event.target) === true) stop()
      },
      passive
    )
    window.addEventListener(
      "keydown",
      (event) => {
        // In a field the same keys move the caret.
        if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return
        interrupt(scrollsBack(event.key, event.shiftKey))
      },
      passive
    )
    return () => {
      listening.abort()
      touching.current = false
      setAway(false)
    }
  }, [end, ready, stop])

  const go = useCallback(() => {
    const mark = end.current
    if (mark === null) return
    stop()
    const box = scrollerOf(mark)
    if (reduced) {
      box.scrollTop = box.scrollHeight
      motion.current = { _tag: "Following" }
      return
    }
    const distance = travelDistance(box.scrollTop, endOf(box), box.clientHeight)
    let started: number | undefined
    // The end is read again each frame, so a photo that loads on the way does not make it fall short.
    const step = (now: number) => {
      started ??= now
      const left = remaining(distance, now - started)
      box.scrollTop = endOf(box) - left
      motion.current =
        left > 0 ? { _tag: "Travelling", frame: window.requestAnimationFrame(step) } : { _tag: "Following" }
    }
    motion.current = { _tag: "Travelling", frame: window.requestAnimationFrame(step) }
  }, [end, stop, reduced])

  return { shown: ready && away, go }
}
