import { AnimatePresence, motion, useDragControls, type PanInfo } from "motion/react"
import { createContext, use, useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { cx } from "../cx.ts"
import { X } from "../icons.tsx"
import { useSpring } from "../motion/reducedMotion.ts"
import { IconButton } from "./IconButton.tsx"

export interface SheetProps {
  readonly open: boolean
  /** Called on Escape, on a tap on the scrim, on the close button, and on a downward fling. */
  readonly onClose: () => void
  readonly title: string
  readonly closeLabel: string
  readonly children: ReactNode
  /** A bar pinned to the bottom of the sheet, for its primary action. */
  readonly footer?: ReactNode
  /** On a desktop: a centred dialog, or a panel along the right edge. A phone always gets the sheet. */
  readonly desktop?: "dialog" | "panel"
  /** A dialog with room for an editor or a grid of photos. */
  readonly wide?: boolean
}

/**
 * How overlays present below this provider. The app sets it once, so every Sheet becomes a dialog
 * or a side panel on a desktop without its caller knowing.
 */
export const OverlayLayout = createContext<"sheet" | "desktop">("sheet")

/** How far, in CSS pixels, or how fast, in px/s, a downward drag must go to dismiss the sheet. */
export const dismissDistance = 120
export const dismissVelocity = 600

/** Whether a drag that ended with this offset and velocity dismisses the sheet. */
export const shouldDismiss = (info: Pick<PanInfo, "offset" | "velocity">): boolean =>
  info.offset.y > dismissDistance || info.velocity.y > dismissVelocity

const focusableSelector =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Makes every other child of `document.body` inert, the app root among them, so assistive tech and
 * the keyboard cannot reach the page behind `overlay`. Returns a function that undoes it, leaving
 * alone anything that was inert already, such as the page behind an earlier sheet.
 */
export const makeSiblingsInert = (overlay: Element): (() => void) => {
  const changed = [...document.body.children].filter(
    (element) => element !== overlay && !element.contains(overlay) && !element.hasAttribute("inert")
  )
  for (const element of changed) element.setAttribute("inert", "")
  return () => {
    for (const element of changed) element.removeAttribute("inert")
  }
}

/**
 * A modal bottom sheet. It rises on a spring, follows the finger from its handle, and closes on a
 * downward fling. Focus moves into it on open, stays inside while open, and returns on close. While
 * open, the page behind it is inert.
 */
export const Sheet = (props: SheetProps) => {
  if (typeof document === "undefined") return null
  return createPortal(
    <AnimatePresence>{props.open ? <SheetPanel key="sheet" {...props} /> : null}</AnimatePresence>,
    document.body
  )
}

type Presentation = "sheet" | "dialog" | "panel"

const overlayClass: Readonly<Record<Presentation, string>> = {
  sheet: "items-end justify-center",
  dialog: "items-center justify-center p-6",
  panel: "items-stretch justify-end"
}

const panelClass: Readonly<Record<Presentation, string>> = {
  sheet: "max-h-[92dvh] w-full max-w-lg rounded-t-sheet shadow-sheet",
  dialog: "max-h-[85dvh] w-full rounded-xl shadow-popover",
  panel: "h-full w-full max-w-md shadow-popover"
}

const SheetPanel = ({ onClose, title, closeLabel, children, footer, desktop = "dialog", wide = false }: SheetProps) => {
  const titleId = useId()
  const overlay = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const drag = useDragControls()
  const { reduced, transition } = useSpring("sheet")
  const presentation: Presentation = use(OverlayLayout) === "sheet" ? "sheet" : desktop
  const fade = { opacity: 0 }
  const shown = { opacity: 1 }
  const hidden = reduced
    ? fade
    : presentation === "sheet"
      ? { y: "100%" }
      : presentation === "panel"
        ? { x: "100%" }
        : { opacity: 0, scale: 0.97 }
  const visible = reduced
    ? shown
    : presentation === "sheet"
      ? { y: 0 }
      : presentation === "panel"
        ? { x: 0 }
        : { opacity: 1, scale: 1 }

  useEffect(() => {
    const root = document.documentElement
    const overflow = root.style.overflow
    root.style.overflow = "hidden"
    const restoreInert = overlay.current === null ? undefined : makeSiblingsInert(overlay.current)
    const previous = document.activeElement
    const first = panel.current?.querySelector<HTMLElement>(focusableSelector)
    ;(first ?? panel.current)?.focus()
    return () => {
      root.style.overflow = overflow
      restoreInert?.()
      // The page did not move while it was locked, and giving focus back must not move it: a browser
      // scrolls to "reveal" a button in a sticky bar.
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== "Tab" || panel.current === null) return
    const focusable = [...panel.current.querySelectorAll<HTMLElement>(focusableSelector)]
    const first = focusable[0]
    const last = focusable.at(-1)
    if (first === undefined || last === undefined) return
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      ref={overlay}
      className={cx("notice-motion fixed inset-0 z-40 flex pb-[var(--notice-room,0px)]", overlayClass[presentation])}
    >
      <motion.div
        aria-hidden="true"
        data-testid="sheet-scrim"
        className="glass-scrim absolute inset-0"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        // [DEBUG-339] slowed on purpose, to show the browser test fail. Not for merging.
        exit={{ opacity: 0, transition: { duration: reduced ? 0.12 : 1.2 } }}
        transition={{ duration: reduced ? 0.12 : 0.24 }}
        onClick={onClose}
      />
      <motion.div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={cx(
          "glass-strong glass-rim relative flex flex-col text-text outline-none",
          panelClass[presentation],
          // One width only: of two, the stylesheet's order would pick the narrower.
          presentation === "dialog" && (wide ? "max-w-2xl" : "max-w-lg")
        )}
        data-presentation={presentation}
        initial={hidden}
        animate={visible}
        exit={hidden}
        transition={transition}
        drag={reduced || presentation !== "sheet" ? false : "y"}
        dragControls={drag}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0.04, bottom: 0.9 }}
        onDragEnd={(_event, info) => {
          if (shouldDismiss(info)) onClose()
        }}
      >
        <div
          className={cx(
            "flex flex-col items-center pt-2",
            presentation === "sheet" && "cursor-grab touch-none active:cursor-grabbing"
          )}
          onPointerDown={(event) => {
            if (presentation !== "sheet") return
            if (event.target instanceof Element && event.target.closest("button") !== null) return
            drag.start(event)
          }}
        >
          {presentation === "sheet" ? (
            <span aria-hidden="true" className="h-1.5 w-10 rounded-full bg-border-strong opacity-40" />
          ) : null}
          <div className="flex w-full items-center gap-2 px-4 pb-2 pt-1">
            <h2 id={titleId} className="flex-1 truncate text-headline text-text">
              {title}
            </h2>
            <IconButton icon={X} label={closeLabel} variant="filled" onClick={onClose} />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">{children}</div>
        {footer === undefined ? null : (
          <div className="border-t border-border px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">{footer}</div>
        )}
      </motion.div>
    </div>
  )
}
