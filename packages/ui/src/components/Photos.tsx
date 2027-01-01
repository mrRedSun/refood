import { AnimatePresence, motion, type PanInfo } from "motion/react"
import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { createPortal } from "react-dom"
import { cx } from "../cx.ts"
import { ChevronLeft, ChevronRight, X } from "../icons.tsx"
import { useSpring } from "../motion/reducedMotion.ts"
import { IconButton } from "./IconButton.tsx"
import { makeSiblingsInert } from "./Sheet.tsx"

export interface Photograph {
  /** What the grid draws, and what the large view does. */
  readonly small: string
  readonly large: string
  /** Names the button that opens it. */
  readonly label: string
}

export interface PhotoViewerLabels {
  readonly title: string
  readonly close: string
  readonly previous: string
  readonly next: string
}

/** How far a finger goes sideways to turn to the next photo. */
const swipeDistance = 60

interface ViewerProps {
  readonly photos: readonly Photograph[]
  readonly start: number
  readonly labels: PhotoViewerLabels
  readonly onClose: () => void
}

/** One photo as large as the screen holds, with the others of its message a press or a swipe away. */
const Viewer = ({ photos, start, labels, onClose }: ViewerProps) => {
  const [at, setAt] = useState(start)
  const overlay = useRef<HTMLDivElement>(null)
  const { reduced } = useSpring("gentle")
  const photo = photos[at]

  useEffect(() => {
    const previous = document.activeElement
    const restoreInert = overlay.current === null ? undefined : makeSiblingsInert(overlay.current)
    overlay.current?.focus()
    return () => {
      restoreInert?.()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  const turn = (by: number) => {
    setAt((current) => (current + by + photos.length) % photos.length)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation()
      onClose()
    } else if (event.key === "ArrowLeft") turn(-1)
    else if (event.key === "ArrowRight") turn(1)
  }

  const onDragEnd = (_event: unknown, { offset }: PanInfo) => {
    if (Math.abs(offset.x) > swipeDistance) turn(offset.x < 0 ? 1 : -1)
  }

  return (
    <motion.div
      ref={overlay}
      role="dialog"
      aria-modal="true"
      aria-label={labels.title}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0.12 : 0.22 }}
      className="fixed inset-0 z-50 flex flex-col bg-bg text-text outline-none"
    >
      <div className="flex justify-end px-3 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
        <IconButton icon={X} label={labels.close} variant="filled" onClick={onClose} />
      </div>
      <motion.div
        className="flex min-h-0 flex-1 touch-pan-y items-center justify-center p-3"
        drag={photos.length > 1 && !reduced ? "x" : false}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.4}
        onDragEnd={onDragEnd}
      >
        {photo === undefined ? null : (
          <motion.img
            key={photo.large}
            src={photo.large}
            alt={photo.label}
            draggable={false}
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            className="max-h-full max-w-full rounded-tall object-contain"
          />
        )}
      </motion.div>
      <div className="flex min-h-11 justify-center gap-6 px-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
        {photos.length < 2 ? null : (
          <>
            <IconButton
              icon={ChevronLeft}
              label={labels.previous}
              variant="filled"
              onClick={() => {
                turn(-1)
              }}
            />
            <IconButton
              icon={ChevronRight}
              label={labels.next}
              variant="filled"
              onClick={() => {
                turn(1)
              }}
            />
          </>
        )}
      </div>
    </motion.div>
  )
}

const tile = "block cursor-pointer overflow-hidden rounded-tall bg-surface-muted"

/** The photos of one message, as a tidy group of one to four that opens each large. */
export const PhotoGroup = ({
  photos,
  labels
}: {
  readonly photos: readonly Photograph[]
  readonly labels: PhotoViewerLabels
}) => {
  const [opened, setOpened] = useState<number | undefined>(undefined)
  const single = photos.length === 1
  return (
    <>
      <div
        className={cx(single ? "flex max-w-[min(75%,20rem)] justify-end" : "grid w-[min(85%,22rem)] grid-cols-2 gap-1")}
      >
        {photos.map((photo, index) => {
          // An odd one out takes the whole first row.
          const wide = photos.length === 3 && index === 0
          return (
            <button
              key={photo.small}
              type="button"
              aria-label={photo.label}
              onClick={() => {
                setOpened(index)
              }}
              className={cx(tile, !single && (wide ? "col-span-2 aspect-2/1" : "aspect-square"))}
            >
              <img
                src={photo.small}
                alt=""
                className={single ? "max-h-72 max-w-full object-cover" : "size-full object-cover"}
              />
            </button>
          )
        })}
      </div>
      {createPortal(
        <AnimatePresence>
          {opened === undefined ? null : (
            <Viewer
              key="viewer"
              photos={photos}
              start={opened}
              labels={labels}
              onClose={() => {
                setOpened(undefined)
              }}
            />
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  )
}
