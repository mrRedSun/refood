import { AnimatePresence, motion } from "motion/react"
import { useCallback, useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react"
import { LiquidPanel } from "./LiquidPanel.tsx"
import { cx } from "../cx.ts"
import { ArrowUp, Icon, Plus, Square, X } from "../icons.tsx"
import { useSpring } from "../motion/reducedMotion.ts"
import { IconButton } from "./IconButton.tsx"
import { Menu, type MenuItem } from "./Menu.tsx"
import { Skeleton } from "./Skeleton.tsx"

export interface ComposerPhoto {
  readonly key: number
  /** None while the photo is still being made ready, and nothing can be sent. */
  readonly url: string | undefined
  /** Names the preview, or says that it is being made ready. */
  readonly label: string
  readonly removeLabel: string
}

export interface ComposerProps {
  readonly value: string
  readonly onValueChange: (value: string) => void
  /** Called with the trimmed text when the Member sends it, which is empty for photos alone. */
  readonly onSend: (text: string) => void
  /** The textarea's accessible name. */
  readonly label: string
  readonly placeholder: string
  readonly sendLabel: string
  /** The longest text the field takes. */
  readonly maxLength?: number
  /** What the button before the field offers, in a menu named `attachLabel`. */
  readonly attachLabel?: string
  readonly attachments?: readonly MenuItem[]
  readonly photos?: readonly ComposerPhoto[]
  readonly onRemovePhoto?: (key: number) => void
  /** Takes the images pasted into the field. */
  readonly onPasteImages?: (files: readonly File[]) => void
  /** While the agent streams, the send button becomes a stop button. */
  readonly streaming?: boolean
  readonly stopLabel?: string
  readonly onStop?: () => void
  readonly className?: string
}

const maxHeight = 168

const noPhotos: readonly ComposerPhoto[] = []

/** The primary pointer is a finger, so the keyboard is an on-screen one with no Shift+Enter. */
export const touchFirstQuery = "(pointer: coarse)"

const Previews = ({
  photos,
  onRemove
}: {
  readonly photos: readonly ComposerPhoto[]
  readonly onRemove: ((key: number) => void) | undefined
}) => {
  const { reduced, transition } = useSpring("snappy")
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, scale: 0.8 }
  return (
    <ul className={cx("flex flex-wrap gap-2", photos.length > 0 && "px-1 pt-1 pb-2")}>
      <AnimatePresence initial={false}>
        {photos.map((photo) => (
          <motion.li
            key={photo.key}
            layout={!reduced}
            initial={hidden}
            animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
            exit={hidden}
            transition={transition}
            className="relative size-18 overflow-hidden rounded-tall bg-surface-muted"
          >
            {photo.url === undefined ? (
              <div role="status" aria-label={photo.label} className="size-full">
                <Skeleton className="size-full" />
              </div>
            ) : (
              <img src={photo.url} alt={photo.label} className="size-full object-cover" />
            )}
            <button
              type="button"
              aria-label={photo.removeLabel}
              title={photo.removeLabel}
              onClick={() => onRemove?.(photo.key)}
              className="absolute top-0 right-0 flex size-11 cursor-pointer items-start justify-end p-1"
            >
              <span className="glass-strong glass-rim flex size-6 items-center justify-center rounded-tag text-text shadow-raised">
                <Icon icon={X} size={14} />
              </span>
            </button>
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  )
}

/**
 * The chat input, which grows with its text. With a keyboard Enter sends and Shift+Enter starts a
 * new line; on a touch device Enter starts the new line and the button sends.
 */
export const Composer = ({
  value,
  onValueChange,
  onSend,
  label,
  placeholder,
  sendLabel,
  maxLength,
  attachLabel,
  attachments,
  photos = noPhotos,
  onRemovePhoto,
  onPasteImages,
  streaming = false,
  stopLabel,
  onStop,
  className
}: ComposerProps) => {
  const field = useRef<HTMLTextAreaElement>(null)
  // Whether the focus came from a finger or a mouse, which need no frame around what they touched.
  const [touched, setTouched] = useState(false)
  const text = value.trim()
  const ready = photos.every((photo) => photo.url !== undefined)
  const canSend = (text.length > 0 || photos.length > 0) && ready && !streaming
  const [choosing, setChoosing] = useState(false)
  const attach = useRef<HTMLButtonElement>(null)
  const menu = useId()
  const closeMenu = useCallback(() => {
    setChoosing(false)
  }, [])

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const images = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"))
    if (images.length === 0 || onPasteImages === undefined) return
    event.preventDefault()
    onPasteImages(images)
  }

  // Fitted to whatever the parent holds: a sent message empties it, and a refused one keeps its text.
  useLayoutEffect(() => {
    const element = field.current
    const row = element?.parentElement
    if (!element || !row) return
    // The row keeps its height while the field is measured at one line. Without that the page is
    // shorter for a moment, and a browser that scrolls it up to fit leaves it there.
    row.style.minHeight = `${String(row.offsetHeight)}px`
    element.style.height = "auto"
    if (value !== "") element.style.height = `${String(Math.min(element.scrollHeight, maxHeight))}px`
    row.style.minHeight = ""
  }, [value])

  const send = () => {
    if (canSend) onSend(text)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
    if (window.matchMedia(touchFirstQuery).matches) return
    event.preventDefault()
    send()
  }

  const offered = attachments !== undefined && attachLabel !== undefined

  return (
    <div className={cx("relative", className)}>
      <AnimatePresence>
        {offered && choosing ? (
          <Menu
            id={menu}
            label={attachLabel}
            items={attachments}
            button={attach}
            onClose={closeMenu}
            className="absolute bottom-full left-0 mb-2"
          />
        ) : null}
      </AnimatePresence>
      <LiquidPanel className="shadow-floating">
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
            "relative flex flex-col nest-control-3",
            "outline-2 outline-transparent transition-[outline-color] duration-150",
            "has-[textarea:focus]:not-data-touched:outline-focus"
          )}
        >
          <Previews photos={photos} onRemove={onRemovePhoto} />
          <div className="flex items-end gap-1">
            {offered ? (
              <IconButton
                ref={attach}
                icon={Plus}
                label={attachLabel}
                aria-haspopup="menu"
                aria-expanded={choosing}
                aria-controls={choosing ? menu : undefined}
                onClick={() => {
                  setChoosing((open) => !open)
                }}
              />
            ) : null}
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
              onPaste={onPaste}
              className={cx(
                "max-h-42 min-h-11 flex-1 resize-none bg-transparent py-2.5 text-body text-text outline-none",
                // Level with the smaller buttons beside it.
                "dense:min-h-9 dense:py-1.5",
                "placeholder:text-text-muted",
                !offered && "pl-3"
              )}
            />
            {streaming && onStop !== undefined && stopLabel !== undefined ? (
              <IconButton icon={Square} label={stopLabel} variant="primary" onClick={onStop} />
            ) : (
              <IconButton icon={ArrowUp} label={sendLabel} variant="primary" type="submit" disabled={!canSend} />
            )}
          </div>
        </form>
      </LiquidPanel>
    </div>
  )
}
