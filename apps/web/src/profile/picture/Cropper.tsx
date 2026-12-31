import { Icon, Minus, Plus } from "@refood/ui"
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { keyPan, keyZoom, maxZoom, minZoom, panCrop, sourceSquare, zoomCrop, type Crop, type Size } from "./crop.ts"
import { drawCrop, type Photo } from "./photo.ts"

/** The round window's share of the stage, the rest showing what is left out. */
const windowShare = 0.84
const margin = (1 - windowShare) / 2
/** Canvas pixels per CSS pixel, at most. */
const maxDensity = 2

export interface CropperProps {
  readonly photo: Photo
  readonly crop: Crop
  readonly busy: boolean
  readonly onCrop: (next: (current: Crop) => Crop) => void
}

interface Point {
  readonly x: number
  readonly y: number
}

/** Where a pointer is, as fractions of the window from its corner. */
const inWindow = (stage: Element, point: Point) => {
  const box = stage.getBoundingClientRect()
  return {
    x: ((point.x - box.left) / box.width - margin) / windowShare,
    y: ((point.y - box.top) / box.height - margin) / windowShare
  }
}

const between = (first: Point, second: Point): Point => ({ x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 })
const apart = (first: Point, second: Point) => Math.hypot(first.x - second.x, first.y - second.y)

/** One gesture step: the fingers or the mouse moved from `before` to `after`. */
const gesture = (stage: Element, size: Size, before: readonly Point[], after: readonly Point[]) => {
  const [a, b] = before
  const [c, d] = after
  if (a === undefined || c === undefined) return undefined
  const from = b === undefined ? a : between(a, b)
  const to = d === undefined ? c : between(c, d)
  const span = stage.getBoundingClientRect().width * windowShare
  const ratio = b === undefined || d === undefined || apart(a, b) === 0 ? 1 : apart(c, d) / apart(a, b)
  return (crop: Crop) => {
    const moved = panCrop(size, crop, (to.x - from.x) / span, (to.y - from.y) / span)
    return ratio === 1 ? moved : zoomCrop(size, moved, moved.zoom * ratio, inWindow(stage, to))
  }
}

const arrows: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-keyPan, 0],
  ArrowRight: [keyPan, 0],
  ArrowUp: [0, -keyPan],
  ArrowDown: [0, keyPan]
}

/**
 * The photo under one round window. Drag or use the arrow keys to move it; pinch, scroll, press
 * plus and minus, or use the slider below to zoom.
 */
export const CropStage = ({ photo, crop, busy, onCrop }: CropperProps) => {
  const { t } = useI18n()
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const size = photo.size

  // Draws the photo around the kept square, so the window over the middle shows exactly that square.
  useEffect(() => {
    const element = canvas.current
    if (element === null) return
    const width = Math.round(element.clientWidth * Math.min(window.devicePixelRatio, maxDensity))
    if (width === 0) return
    if (element.width !== width) {
      element.width = width
      element.height = width
    }
    const context = element.getContext("2d")
    if (context === null) return
    const { edge, x, y } = sourceSquare(photo.size, crop)
    const scale = (width * windowShare) / edge
    context.clearRect(0, 0, width, width)
    context.imageSmoothingQuality = "high"
    context.setTransform(scale, 0, 0, scale, width * margin - x * scale, width * margin - y * scale)
    context.drawImage(photo.source, 0, 0, photo.size.width, photo.size.height)
    context.setTransform(1, 0, 0, 1, 0, 0)
  }, [photo, crop])

  // The button that opened this is gone, so focus would otherwise fall out of the dialog.
  useEffect(() => {
    stage.current?.focus({ preventScroll: true })
  }, [])

  // React's wheel listener is passive, so the dialog would scroll under the zoom.
  useEffect(() => {
    const element = stage.current
    if (element === null) return
    const zoom = (event: WheelEvent) => {
      event.preventDefault()
      const at = inWindow(element, { x: event.clientX, y: event.clientY })
      onCrop((current) => zoomCrop(size, current, current.zoom * Math.exp(-event.deltaY / 500), at))
    }
    element.addEventListener("wheel", zoom, { passive: false })
    return () => {
      element.removeEventListener("wheel", zoom)
    }
  }, [onCrop, size])

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return
    const before = [...pointers.current.values()]
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const next = gesture(event.currentTarget, size, before, [...pointers.current.values()])
    if (next !== undefined) onCrop(next)
  }
  const lift = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const arrow = arrows[event.key]
    const factor = event.key === "+" || event.key === "=" ? keyZoom : event.key === "-" ? 1 / keyZoom : undefined
    if (arrow !== undefined) onCrop((current) => panCrop(size, current, ...arrow))
    else if (factor !== undefined) onCrop((current) => zoomCrop(size, current, current.zoom * factor))
    else return
    event.preventDefault()
  }

  return (
    <div
      ref={stage}
      role="application"
      aria-label={t.profile.picture.cropLabel}
      aria-busy={busy}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
      }}
      onPointerMove={onPointerMove}
      onPointerUp={lift}
      onPointerCancel={lift}
      className="relative aspect-square w-full cursor-grab touch-none overflow-hidden rounded-xl bg-surface-muted select-none active:cursor-grabbing aria-busy:opacity-60"
    >
      <canvas ref={canvas} className="size-full" />
      <svg aria-hidden="true" viewBox="0 0 100 100" className="pointer-events-none absolute inset-0 size-full">
        <path
          fillRule="evenodd"
          className="fill-surface opacity-75"
          d="M0 0H100V100H0ZM8 50a42 42 0 1 0 84 0a42 42 0 1 0 -84 0Z"
        />
        <circle cx="50" cy="50" r="42" fill="none" strokeWidth="0.4" className="stroke-border-strong" />
      </svg>
    </div>
  )
}

export const ZoomSlider = ({ photo, crop, busy, onCrop }: CropperProps) => {
  const { t } = useI18n()
  return (
    <label className="flex min-h-11 items-center gap-3 text-text-muted">
      <span className="sr-only">{t.profile.picture.zoom}</span>
      <Icon icon={Minus} size={18} className="shrink-0" />
      <input
        type="range"
        min={minZoom}
        max={maxZoom}
        step={0.01}
        value={crop.zoom}
        disabled={busy}
        onChange={(event) => {
          const zoom = event.currentTarget.valueAsNumber
          onCrop((current) => zoomCrop(photo.size, current, zoom))
        }}
        className="h-11 min-w-0 flex-1 cursor-pointer accent-primary"
      />
      <Icon icon={Plus} size={18} className="shrink-0" />
    </label>
  )
}

/** The kept square as Members will see it, round, drawn at twice the size it is shown. */
export const CropPreview = ({
  photo,
  crop,
  pixels,
  className
}: {
  readonly photo: Photo
  readonly crop: Crop
  readonly pixels: number
  readonly className: string
}) => {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (canvas.current !== null) drawCrop(canvas.current, photo, crop)
  }, [photo, crop])
  return (
    <canvas
      ref={canvas}
      width={pixels * maxDensity}
      height={pixels * maxDensity}
      aria-hidden="true"
      className={`shrink-0 rounded-full ${className}`}
    />
  )
}
