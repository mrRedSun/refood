import { Ellipsis, FloatingButton, IconButton, Menu, type MenuItem } from "@refood/ui"
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from "react"
import { createPortal } from "react-dom"

/** Room a menu needs to the left of its button before it hangs from the button's right edge. */
const menuWidth = 260

/** Where a menu floats beside its button: away from the nearer edges of the window. */
const beside = (button: DOMRect): CSSProperties => ({
  position: "fixed",
  ...(button.bottom > window.innerHeight / 2
    ? { bottom: window.innerHeight - button.top + 6 }
    : { top: button.bottom + 6 }),
  ...(button.right > menuWidth
    ? { right: Math.max(8, window.innerWidth - button.right) }
    : { left: Math.max(8, button.left) })
})

/**
 * A "…" button and its menu. The menu hangs in the page's body, so no card, column or scrolling box
 * cuts it off, and it closes when the page scrolls away under it.
 */
export const MoreButton = ({
  label,
  items,
  onPhoto = false,
  className
}: {
  readonly label: string
  readonly items: readonly MenuItem[]
  readonly onPhoto?: boolean
  readonly className?: string
}) => {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<CSSProperties | undefined>(undefined)
  const close = useCallback(() => {
    setAt(undefined)
  }, [])

  useEffect(() => {
    if (at === undefined) return
    const from = button.current?.getBoundingClientRect().top ?? 0
    // A scroll event can arrive for movement that ended before the menu opened, so it is the button
    // having moved that closes the menu.
    const onScroll = () => {
      if (Math.abs((button.current?.getBoundingClientRect().top ?? from) - from) > 4) close()
    }
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", close)
    return () => {
      window.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("resize", close)
    }
  }, [at, close])

  const props = {
    ref: button,
    label,
    "aria-haspopup": "menu" as const,
    "aria-expanded": at !== undefined,
    "aria-controls": at === undefined ? undefined : id,
    onClick: () => {
      setAt(at === undefined && button.current !== null ? beside(button.current.getBoundingClientRect()) : undefined)
    }
  }

  return (
    <>
      {onPhoto ? (
        <FloatingButton {...props} icon={Ellipsis} tone="photo" className={className} />
      ) : (
        <IconButton {...props} icon={Ellipsis} className={className} />
      )}
      {at === undefined
        ? null
        : createPortal(
            <div style={at} className="z-40">
              <Menu id={id} label={label} items={items} button={button} onClose={close} />
            </div>,
            document.body
          )}
    </>
  )
}
