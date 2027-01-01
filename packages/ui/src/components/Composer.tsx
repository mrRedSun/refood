import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react"
import { cx } from "../cx.ts"
import { ArrowUp, Plus, Square } from "../icons.tsx"
import { IconButton } from "./IconButton.tsx"

export interface ComposerProps {
  readonly value: string
  readonly onValueChange: (value: string) => void
  /** Called with the trimmed text when the Member sends it. */
  readonly onSend: (text: string) => void
  /** The textarea's accessible name. */
  readonly label: string
  readonly placeholder: string
  readonly sendLabel: string
  /** The longest text the field takes. */
  readonly maxLength?: number
  readonly attachLabel?: string
  readonly onAttach?: () => void
  /** While the agent streams, the send button becomes a stop button. */
  readonly streaming?: boolean
  readonly stopLabel?: string
  readonly onStop?: () => void
  readonly className?: string
}

const maxHeight = 168

/** The chat input. Enter sends, Shift+Enter starts a new line, and the field grows with its text. */
export const Composer = ({
  value,
  onValueChange,
  onSend,
  label,
  placeholder,
  sendLabel,
  maxLength,
  attachLabel,
  onAttach,
  streaming = false,
  stopLabel,
  onStop,
  className
}: ComposerProps) => {
  const field = useRef<HTMLTextAreaElement>(null)
  // Whether the focus came from a finger or a mouse, which need no frame around what they touched.
  const [touched, setTouched] = useState(false)
  const text = value.trim()
  const canSend = text.length > 0 && !streaming

  // Fitted to whatever the parent holds: a sent message empties it, and a refused one keeps its text.
  useLayoutEffect(() => {
    const element = field.current
    if (element === null) return
    element.style.height = "auto"
    if (value !== "") element.style.height = `${String(Math.min(element.scrollHeight, maxHeight))}px`
  }, [value])

  const send = () => {
    if (canSend) onSend(text)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send()
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
      onPointerDown={() => {
        setTouched(true)
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setTouched(false)
      }}
      onKeyDown={(event) => {
        if (event.key === "Tab") setTouched(false)
      }}
      data-touched={touched ? "" : undefined}
      className={cx(
        "glass glass-rim flex items-end gap-1 rounded-sheet p-1.5 shadow-floating",
        "outline-2 outline-transparent transition-[outline-color] duration-150",
        "has-[textarea:focus]:not-data-touched:outline-focus",
        className
      )}
    >
      {onAttach === undefined || attachLabel === undefined ? null : (
        <IconButton icon={Plus} label={attachLabel} onClick={onAttach} />
      )}
      <textarea
        ref={field}
        rows={1}
        value={value}
        aria-label={label}
        placeholder={placeholder}
        maxLength={maxLength}
        onChange={(event) => {
          onValueChange(event.target.value)
        }}
        onKeyDown={onKeyDown}
        className={cx(
          "max-h-42 min-h-11 flex-1 resize-none bg-transparent py-2.5 text-body text-text outline-none",
          // Level with the smaller buttons beside it.
          "dense:min-h-9 dense:py-1.5",
          "placeholder:text-text-muted",
          onAttach === undefined && "pl-3"
        )}
      />
      {streaming && onStop !== undefined && stopLabel !== undefined ? (
        <IconButton icon={Square} label={stopLabel} variant="primary" onClick={onStop} />
      ) : (
        <IconButton icon={ArrowUp} label={sendLabel} variant="primary" type="submit" disabled={!canSend} />
      )}
    </form>
  )
}
