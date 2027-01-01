// Watches how far the end of the conversation is, moves there and keeps there. Nothing here reads the
// layout or changes state as the page scrolls: two IntersectionObservers say when a threshold is
// crossed.
import { scrollerOf, usePrefersReducedMotion } from "@refood/ui"
import { useCallback, useEffect, useRef, useState, type RefObject } from "react"
import { remaining, scrollsBack, travelDistance, watchMargins } from "./scrolling.ts"

/** What the view does about the end of the conversation. */
type Motion =
  | { readonly _tag: "Still" }
  | { readonly _tag: "Travelling"; readonly frame: number }
  /** It arrived, and stays at the end as the reply grows, until the Member scrolls back. */
  | { readonly _tag: "Following" }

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

export interface ToNewest {
  /** Whether the button belongs on the screen. */
  readonly shown: boolean
  readonly go: () => void
}

/**
 * `end` is the mark just after the conversation and `dock` the composer's holder under it. `ready` is
 * false while a chat loads or has nothing in it, and `entries` counts its messages: a new one is the
 * Member's own, which the view is then taken to, so following ends. While a reply is `writing`, the
 * Member has sent here, so the button need not wait for them to move.
 */
export const useToNewest = (
  end: RefObject<HTMLElement | null>,
  dock: RefObject<HTMLElement | null>,
  ready: boolean,
  entries: number,
  writing: boolean
): ToNewest => {
  const [away, setAway] = useState(false)
  // A chat starts at its top, so the button waits for the Member to have moved.
  const [moved, setMoved] = useState(false)
  const motion = useRef<Motion>(still)
  const touching = useRef(false)
  const reduced = usePrefersReducedMotion()
  if (ready && writing && !moved) setMoved(true)

  const stop = useCallback(() => {
    if (motion.current._tag === "Travelling") window.cancelAnimationFrame(motion.current.frame)
    motion.current = still
  }, [])

  useEffect(stop, [stop, entries])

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

    const pin = () => {
      if (motion.current._tag === "Following" && !touching.current) box.scrollTop = box.scrollHeight
    }
    const sizes = new ResizeObserver((changed) => {
      if (changed.some((change) => change.target === holder)) watch()
      pin()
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
    // A movement stops at any touch; following only ends on the way back.
    const interrupt = (back: boolean) => {
      if (back || motion.current._tag === "Travelling") stop()
    }
    // Listened for once the router has put the new screen at its top, which is not the Member's move.
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        events.addEventListener(
          "scroll",
          () => {
            setMoved(true)
          },
          { ...passive, once: true }
        )
      })
    })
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
        if (scrollsBack(event.key, event.shiftKey)) stop()
      },
      passive
    )
    return () => {
      window.cancelAnimationFrame(frame)
      listening.abort()
      touching.current = false
      stop()
      setMoved(false)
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

  return { shown: ready && moved && away, go }
}
