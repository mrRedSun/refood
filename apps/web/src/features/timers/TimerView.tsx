// A timer up close: the tile, what to do when it ends, its controls, and the timers beside it. A
// phone shows it in a sheet over the step, a computer in a panel beside the step.
import {
  Button,
  Check,
  ChefHat,
  cx,
  formatClock,
  Icon,
  IconButton,
  Pause,
  Play,
  RotateCcw,
  Sheet,
  TimerTile,
  TimerTileButton,
  X,
  type IconGlyph,
  type TimerFace
} from "@refood/ui"
import { Option } from "effect"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { useMinutesText } from "../recipes/parts/Facts.tsx"
import { useStepLength } from "../recipes/parts/Method.tsx"
import { changesOf, faceOfEntry, type TimerEntry } from "./model.ts"
import type { TimerViewState } from "./useTimerView.ts"

/** What a timer is doing, in words. */
export const useTimerStatus = () => {
  const words = useI18n().t.timer
  return (entry: TimerEntry): string => {
    switch (entry.state._tag) {
      case "Idle":
        return words.standing
      case "Paused":
        return words.paused
      case "Running":
        return entry.leftMs === 0 ? words.timeUp : words.readyAt(new Date(entry.state.endsAt))
    }
  }
}

/**
 * Says the state and the time left to a screen reader when the state or the end changes, and is
 * otherwise still: a clock read out every second would drown the kitchen.
 */
const Spoken = ({ entry, status }: { readonly entry: TimerEntry; readonly status: string }) => {
  const words = useI18n().t.timer
  const minutes = useMinutesText()
  const key = `${entry.id} ${status}`
  const say = () =>
    [
      `${entry.name}: ${status}`,
      ...(entry.leftMs === 0 ? [] : [words.left(minutes(Math.max(1, Math.round(entry.leftMs / 60_000))))])
    ].join(", ")
  const [said, setSaid] = useState({ key, text: say() })
  if (said.key !== key) setSaid({ key, text: say() })
  return (
    <p role="status" className="sr-only">
      {said.text}
    </p>
  )
}

const mainAction: Readonly<Record<TimerFace, { readonly icon: IconGlyph; readonly act: "start" | "pause" | "clear" }>> =
  {
    standing: { icon: Play, act: "start" },
    running: { icon: Pause, act: "pause" },
    paused: { icon: Play, act: "start" },
    ended: { icon: Check, act: "clear" }
  }

export const useMainLabel = () => {
  const words = useI18n().t.timer
  const labels: Readonly<Record<TimerFace, string>> = {
    standing: words.start,
    running: words.pause,
    paused: words.goOn,
    ended: words.clear
  }
  return (face: TimerFace): string => labels[face]
}

/** The one thing to do with a timer now: pause it, let it go on, or clear it once its time is up. */
export const MainAction = ({
  view,
  entry,
  className
}: {
  readonly view: Pick<TimerViewState, "actions">
  readonly entry: TimerEntry
  readonly className?: string
}) => {
  const label = useMainLabel()
  const face = faceOfEntry(entry)
  const { act, icon } = mainAction[face]
  return (
    <Button
      size="lg"
      icon={icon}
      className={className ?? ""}
      onClick={() => {
        view.actions[act](entry.id)
      }}
    >
      {label(face)}
    </Button>
  )
}

const Cue = ({ entry }: { readonly entry: TimerEntry }) => {
  const words = useI18n().t.timer
  const ended = faceOfEntry(entry) === "ended"
  return entry.atEnd === undefined ? null : (
    <p className="flex items-start gap-3 text-body text-text">
      <Icon icon={ChefHat} size={22} className="mt-0.5 shrink-0 text-accent" />
      <span className="min-w-0">
        <span className="block text-footnote text-text-muted">{ended ? words.now : words.atEnd}</span>
        <span className={ended ? "font-semibold" : ""}>{entry.atEnd}</span>
      </span>
    </p>
  )
}

const quiet =
  "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control text-callout font-medium text-text-muted transition-colors hover:text-text"

const Controls = ({ view, entry }: { readonly view: TimerViewState; readonly entry: TimerEntry }) => {
  const words = useI18n().t.timer
  const length = useStepLength()
  const minutes = useMinutesText()
  const face = faceOfEntry(entry)
  const whole = entry.wholeMs / 1000
  return (
    <div className="flex flex-col gap-2">
      {/* Side by side where the words fit; else the main action takes a line of its own. */}
      <div className="flex flex-wrap gap-3">
        <div className="flex h-14 min-w-36 flex-1 overflow-hidden rounded-tall border border-border bg-surface shadow-raised">
          {changesOf(face).map((change, index) => (
            <button
              key={index}
              type="button"
              aria-label={words.changeLabel(change)}
              onClick={() => {
                view.actions.extend(entry.id, change)
              }}
              className={cx(
                "flex-1 cursor-pointer text-body font-semibold whitespace-nowrap text-text tabular-nums transition-colors hover:bg-surface-muted active:bg-surface-pressed",
                index > 0 && "border-l border-border"
              )}
            >
              {words.change(change)}
            </button>
          ))}
        </div>
        <MainAction
          view={view}
          entry={entry}
          className="min-h-14! grow-999 rounded-tall! px-3! font-semibold whitespace-nowrap"
        />
      </div>
      <div className="flex flex-wrap justify-between gap-x-4">
        {face === "standing" ? null : (
          <button
            type="button"
            className={quiet}
            onClick={() => {
              view.actions.reset(entry.id)
            }}
          >
            <Icon icon={RotateCcw} size={18} className="-ml-0.5 shrink-0" />
            {words.reset(whole % 60 === 0 ? minutes(whole / 60) : length(whole))}
          </button>
        )}
        {/* Once the time is up, the main action takes the timer away. */}
        {face === "ended" ? null : (
          <button
            type="button"
            className={cx(quiet, "ml-auto")}
            onClick={() => {
              view.actions.clear(entry.id)
            }}
          >
            <Icon icon={X} size={18} className="shrink-0" />
            {words.cancel}
          </button>
        )}
      </div>
    </div>
  )
}

/** The small tile of a timer, named for what it opens. */
export const SmallTile = ({
  entry,
  onPress,
  className
}: {
  readonly entry: TimerEntry
  readonly onPress: () => void
  readonly className?: string
}) => {
  const { t } = useI18n()
  const status = useTimerStatus()
  return (
    <TimerTileButton
      state={entry.state}
      leftMs={entry.leftMs}
      name={entry.name}
      label={`${t.mealPrep.timerMenu(entry.name)}, ${formatClock(entry.leftMs)}, ${status(entry)}`}
      onPress={onPress}
      className={className ?? ""}
    />
  )
}

const Body = ({ view, entry }: { readonly view: TimerViewState; readonly entry: TimerEntry }) => {
  const words = useI18n().t.timer
  const status = useTimerStatus()(entry)
  const tile = useRef<HTMLDivElement>(null)
  const others = view.entries.filter(({ id }) => id !== entry.id)
  return (
    <div className="flex flex-col gap-4">
      <TimerTile
        ref={tile}
        state={entry.state}
        leftMs={entry.leftMs}
        name={entry.name}
        place={entry.place}
        mark={entry.mark}
        status={status}
      />
      <Spoken entry={entry} status={status} />
      <Cue entry={entry} />
      <Controls view={view} entry={entry} />
      {others.length === 0 ? null : (
        <section aria-label={words.others}>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-callout font-semibold text-text-muted">{words.others}</h3>
            <button
              type="button"
              className="min-h-11 cursor-pointer text-callout font-semibold whitespace-nowrap text-text underline decoration-border-strong underline-offset-4"
              onClick={() => {
                view.setAsking(true)
              }}
            >
              {words.clearAll}
            </button>
          </div>
          <ul className="grid grid-cols-2 gap-3">
            {others.map((other) => (
              <li key={other.id} className="grid min-w-0">
                <SmallTile
                  entry={other}
                  onPress={() => {
                    view.open(other.id)
                    // The pressed tile goes away, so the focus goes where its timer went.
                    tile.current?.focus()
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** Every timer goes at once, so it is asked first. */
export const ClearAllSheet = ({ view }: { readonly view: TimerViewState }) => {
  const { t } = useI18n()
  const words = t.timer
  const keep = () => {
    view.setAsking(false)
  }
  return (
    <Sheet open={view.asking} onClose={keep} title={words.clearAllTitle(view.entries.length)} closeLabel={t.close}>
      <div className="flex flex-col gap-5 pb-2">
        <p className="text-body text-text-muted">{words.clearAllText(view.entries.map(({ name }) => name))}</p>
        <div className="grid grid-cols-2 gap-3">
          <Button size="lg" variant="secondary" className="px-3!" onClick={keep}>
            {words.keep}
          </Button>
          <Button
            size="lg"
            className="px-3!"
            onClick={() => {
              view.actions.clearAll()
              view.close()
            }}
          >
            {words.clearAll}
          </Button>
        </div>
      </div>
    </Sheet>
  )
}

const useTitle = (view: TimerViewState): string => {
  const words = useI18n().t.timer
  return view.entries.length > 1 ? words.several : words.one
}

/** On a phone, or a tablet on the counter: a sheet over the step. */
export const TimerSheet = ({ view }: { readonly view: TimerViewState }) => {
  const { t } = useI18n()
  const title = useTitle(view)
  return (
    <>
      <Sheet open={Option.isSome(view.shown)} onClose={view.close} title={title} closeLabel={t.close}>
        {Option.match(view.shown, { onNone: () => null, onSome: (entry) => <Body view={view} entry={entry} /> })}
      </Sheet>
      <ClearAllSheet view={view} />
    </>
  )
}

const Panel = ({
  view,
  entry,
  className
}: {
  readonly view: TimerViewState
  readonly entry: TimerEntry
  readonly className: string
}) => {
  const { t } = useI18n()
  const title = useId()
  const text = useTitle(view)
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = panel.current
    const previous = document.activeElement
    element?.focus({ preventScroll: true })
    return () => {
      // Back to where it came from, unless the cook has gone on to something else meanwhile.
      const gone = document.activeElement === document.body || element?.contains(document.activeElement) === true
      if (gone && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return (
    <aside
      ref={panel}
      aria-labelledby={title}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") view.close()
      }}
      className={cx("glass-strong overflow-y-auto border-l border-border-glass text-text outline-none", className)}
    >
      <div className="flex items-center justify-between gap-3 pb-4">
        <h2 id={title} className="text-headline">
          {text}
        </h2>
        <IconButton icon={X} label={t.close} variant="filled" onClick={view.close} />
      </div>
      <Body view={view} entry={entry} />
    </aside>
  )
}

/**
 * On a computer: the timer beside the step, in the place of `instead`, which is there again once it
 * closes. It is not a dialog: the step stays in use, with its keys.
 */
export const TimerPanel = ({
  view,
  className,
  children
}: {
  readonly view: TimerViewState
  /** Its width and padding, those of the column it stands in for. */
  readonly className: string
  /** The column, told whether it gives way. */
  readonly children: (hidden: boolean) => ReactNode
}) => (
  <>
    {children(Option.isSome(view.shown))}
    {Option.match(view.shown, {
      onNone: () => null,
      onSome: (entry) => <Panel view={view} entry={entry} className={className} />
    })}
    <ClearAllSheet view={view} />
  </>
)
