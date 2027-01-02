import { useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react"
import { cx } from "../cx.ts"
import { Bell, Clock, Icon, Pause, Timer, type IconGlyph } from "../icons.tsx"
import { formatClock, timerFace, type TimerFace, type TimerState } from "./timer.ts"

interface Box {
  readonly width: number
  readonly height: number
  readonly radius: number
}

const sameBox = (a: Box | undefined, b: Box): boolean =>
  a?.width === b.width && a.height === b.height && a.radius === b.radius

/** The room between the tile's edge and its line. */
const gap = 5

/** The line along the edge of a tile: from the middle of the top, clockwise. */
export const rimPath = ({ width, height, radius }: Box, stroke: number) => {
  const inset = stroke / 2 + gap
  const corner = Math.max(0, radius - inset)
  const right = width - inset
  const bottom = height - inset
  const turn = (x: number, y: number) => `A${String(corner)} ${String(corner)} 0 0 1 ${String(x)} ${String(y)}`
  return {
    d: [
      `M${String(width / 2)} ${String(inset)}H${String(right - corner)}`,
      `${turn(right, inset + corner)}V${String(bottom - corner)}`,
      `${turn(right - corner, bottom)}H${String(inset + corner)}`,
      `${turn(inset, bottom - corner)}V${String(inset + corner)}`,
      `${turn(inset + corner, inset)}Z`
    ].join(""),
    length: 2 * (width + height - 4 * inset) - 8 * corner + 2 * Math.PI * corner
  }
}

interface Look {
  readonly line: string
  /** Broken into dashes, so that a timer that does not count is known without its colour. */
  readonly dashed: boolean
  readonly icon: IconGlyph
  /** Moves the sign's own margin out, so that its drawing starts where the words above it do. */
  readonly pull: string
}

const looks: Readonly<Record<TimerFace, Look>> = {
  standing: { line: "stroke-text-muted", dashed: true, icon: Timer, pull: "-ml-0.5" },
  running: { line: "stroke-accent", dashed: false, icon: Clock, pull: "-ml-px" },
  paused: { line: "stroke-text-muted", dashed: true, icon: Pause, pull: "-ml-1" },
  ended: { line: "stroke-on-warning-soft", dashed: false, icon: Bell, pull: "-ml-0.5" }
}

/** The line around a tile. It empties as the time runs, and is whole again once the time is up. */
const Rim = ({
  face,
  share,
  stroke
}: {
  readonly face: TimerFace
  readonly share: number
  readonly stroke: number
}) => {
  const dashes = useId()
  const svg = useRef<SVGSVGElement>(null)
  const [box, setBox] = useState<Box | undefined>(undefined)
  useLayoutEffect(() => {
    const tile = svg.current?.parentElement
    if (tile === null || tile === undefined) return
    const measure = () => {
      const next: Box = {
        width: tile.offsetWidth,
        height: tile.offsetHeight,
        radius: Number.parseFloat(getComputedStyle(tile).borderTopLeftRadius) || 0
      }
      setBox((current) => (sameBox(current, next) ? current : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(tile)
    return () => {
      observer.disconnect()
    }
  }, [])
  const { dashed, line } = looks[face]
  const rim = box === undefined || box.width === 0 ? undefined : rimPath(box, stroke)
  const ticks = rim === undefined ? 0 : Math.round(rim.length / (stroke * 2.3))
  return (
    <svg
      ref={svg}
      aria-hidden="true"
      focusable="false"
      className="pointer-events-none absolute -inset-px size-[calc(100%+2px)]"
    >
      {rim === undefined ? null : (
        <>
          {dashed ? (
            <mask id={dashes}>
              <path
                d={rim.d}
                fill="none"
                stroke="white"
                strokeWidth={stroke + 2}
                pathLength={ticks * 2}
                strokeDasharray="1.1 0.9"
              />
            </mask>
          ) : null}
          {face === "ended" ? null : <path d={rim.d} fill="none" strokeWidth={stroke} className="stroke-track" />}
          <path
            d={rim.d}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap={dashed ? "butt" : "round"}
            pathLength={1}
            strokeDasharray={`${String(face === "ended" ? 1 : share)} 1`}
            mask={dashed ? `url(#${dashes})` : undefined}
            className={cx(line, "transition-[stroke-dasharray] duration-500 ease-out motion-reduce:transition-none")}
          />
        </>
      )}
    </svg>
  )
}

const shareOf = ({ durationMs }: TimerState, leftMs: number): number =>
  durationMs <= 0 ? 0 : Math.min(1, Math.max(0, leftMs / durationMs))

const surface = (face: TimerFace): string =>
  face === "ended" ? "bg-warning-soft text-on-warning-soft" : "bg-surface text-text"

/** As wide as the tile lets it be: one size for 5:00 and 27:42, smaller ones from an hour up. */
const clockSize = (clock: string): string =>
  clock.length <= 5 ? "text-[min(36cqi,8rem)]" : clock.length <= 7 ? "text-[min(27cqi,8rem)]" : "text-[min(23cqi,8rem)]"

export interface TimerTileProps {
  readonly state: TimerState
  readonly leftMs: number
  readonly name: string
  /** Where it stands, such as "Large pot, low heat". */
  readonly place?: string | undefined
  /** The sign of what is timed, before its name. */
  readonly mark?: ReactNode
  /** What the timer is doing, in words: "Ready at 13:24", "Paused", "Time is up". */
  readonly status: string
  readonly ref?: Ref<HTMLDivElement>
}

/**
 * One timer, to be read from across the kitchen: the time left across the whole tile, and around it a
 * line that empties. Counting, held and run out differ by the line, the sign and the words, not only
 * by colour. The tile can take the focus, for when it comes to show another timer.
 */
export const TimerTile = ({ state, leftMs, name, place, mark, status, ref }: TimerTileProps) => {
  const face = timerFace(state, leftMs)
  const clock = formatClock(leftMs)
  const { icon, pull } = looks[face]
  return (
    <div
      ref={ref}
      role="group"
      aria-label={name}
      tabIndex={-1}
      data-face={face}
      className={cx("relative rounded-xl border border-border-glass p-7 shadow-card outline-none", surface(face))}
    >
      <Rim face={face} share={shareOf(state, leftMs)} stroke={10} />
      <div className="@container flex flex-col gap-5">
        <div className="flex items-center gap-3">
          {mark}
          <div className="min-w-0">
            <h3 className="text-title break-words">{name}</h3>
            {place === undefined ? null : (
              <p className={cx("text-callout", face === "ended" ? "" : "text-text-muted")}>{place}</p>
            )}
          </div>
        </div>
        <p
          role="timer"
          // The figures carry a margin of their own, which the pull takes back.
          className={cx(
            "-ml-[0.035em] leading-[0.9] font-bold tracking-[-0.045em] whitespace-nowrap tabular-nums",
            clockSize(clock)
          )}
        >
          {clock}
        </p>
        <p className="flex items-center gap-2 text-title tabular-nums">
          <Icon icon={icon} size={22} className={cx("shrink-0", pull)} />
          {status}
        </p>
      </div>
    </div>
  )
}

export interface TimerTileButtonProps {
  readonly state: TimerState
  readonly leftMs: number
  readonly name: string
  /** What pressing it does, with the name and the state in it. */
  readonly label: string
  readonly onPress: () => void
  readonly className?: string
}

/** The same tile in small, for a timer beside another or beside its step. Pressing it opens it. */
export const TimerTileButton = ({ state, leftMs, name, label, onPress, className }: TimerTileButtonProps) => {
  const face = timerFace(state, leftMs)
  const { dashed, icon } = looks[face]
  return (
    <button
      type="button"
      aria-label={label}
      data-face={face}
      onClick={onPress}
      className={cx(
        "relative flex min-h-24 min-w-0 cursor-pointer flex-col justify-center gap-0.5 rounded-tall border border-border-glass px-5 py-4 text-left shadow-raised transition-transform duration-150 active:scale-[0.97]",
        surface(face),
        className
      )}
    >
      <Rim face={face} share={shareOf(state, leftMs)} stroke={6} />
      <span className="flex items-center gap-2 text-section tabular-nums">
        <span role="timer">{formatClock(leftMs)}</span>
        {dashed || face === "ended" ? <Icon icon={icon} size={18} className="shrink-0" /> : null}
      </span>
      <span className="line-clamp-2 text-callout break-words">{name}</span>
    </button>
  )
}
