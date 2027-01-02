import { usePrefersReducedMotion } from "@refood/ui"
import { useRouter } from "@tanstack/react-router"
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { travelOrigin } from "../../app/transitions/travel.ts"
import { hasOwnDock } from "../../app/tabs.ts"
import { dayAt } from "./model/dishes.ts"

/**
 * Keeps the strip of days and the scrolled page in step. The page opens at `opensAt`, unless it is
 * the way back from a Recipe, which puts the dish where it was pressed; a tap goes to a day, and
 * scrolling moves the mark. `header` is what stays above the days. While `lead.first` holds, the page
 * opens at `lead.element` instead, which stands right above that day: the meal prep still to cook.
 */
export const useDayScroll = (
  opensAt: number | undefined,
  header: RefObject<HTMLElement | null>,
  lead?: { readonly element: RefObject<HTMLElement | null>; readonly first: boolean }
) => {
  const router = useRouter()
  const reduced = usePrefersReducedMotion()
  const sections = useRef<(HTMLElement | null)[]>([])
  // Read as the page is first drawn, while the router still says where the reader was.
  const [opening] = useState(() =>
    hasOwnDock(router.state.resolvedLocation?.pathname ?? "") && travelOrigin()?.href === router.state.location.href
      ? undefined
      : opensAt
  )
  const [active, setActive] = useState(opensAt ?? 0)
  /** Until the reader moves the page, the mark stays on the day it was sent to. */
  const held = useRef(true)

  const scrollTo = useCallback(
    (section: HTMLElement | null | undefined, behavior: ScrollBehavior) => {
      if (section === null || section === undefined) return
      const under = header.current?.getBoundingClientRect().height ?? 0
      window.scrollTo({ top: section.getBoundingClientRect().top + window.scrollY - under - 8, behavior })
    },
    [header]
  )
  const scrollToDay = useCallback(
    (day: number, behavior: ScrollBehavior) => {
      scrollTo(sections.current[day], behavior)
    },
    [scrollTo]
  )
  const leadFirst = lead?.first === true
  const leadElement = lead?.element

  useLayoutEffect(() => {
    if (opening === undefined) return
    // The meal prep may be known only after the days are drawn: then the page moves up to it, once.
    const open = () => {
      if (leadFirst && leadElement?.current) scrollTo(leadElement.current, "instant")
      else scrollToDay(opening, "instant")
    }
    if (held.current) open()
    // The router puts a new page at its top once it has drawn it, so the day is found again then.
    return router.subscribe("onRendered", () => {
      if (held.current) open()
    })
  }, [opening, router, scrollTo, scrollToDay, leadFirst, leadElement])

  useEffect(() => {
    const release = () => {
      held.current = false
    }
    const follow = () => {
      if (held.current) return
      const line = (header.current?.getBoundingClientRect().bottom ?? 0) + 48
      setActive(
        dayAt(
          sections.current.map((section) => section?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY),
          line
        )
      )
    }
    const moves = ["wheel", "pointerdown", "keydown"] as const
    for (const move of moves) window.addEventListener(move, release, { passive: true })
    window.addEventListener("scroll", follow, { passive: true })
    return () => {
      for (const move of moves) window.removeEventListener(move, release)
      window.removeEventListener("scroll", follow)
    }
  }, [header])

  return {
    active,
    /** Names a day's section as it is drawn. */
    section: (day: number) => (element: HTMLElement | null) => {
      sections.current[day] = element
    },
    goTo: (day: number) => {
      held.current = true
      setActive(day)
      scrollToDay(day, reduced ? "instant" : "smooth")
    }
  }
}
