import { Button, Camera, Composer, Image, PhotoGroup, Link, RotateCcw, Skeleton, UserMessage } from "@refood/ui"
import { useRef, useSyncExternalStore, type ChangeEvent, type RefObject } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { ImportSheet } from "./ImportSheet.tsx"
import { readyPhotos, shownSources, type ShownPhoto } from "./photos.ts"
import { useAddPhotos } from "./useAddPhotos.ts"
import { TurnView } from "./TurnView.tsx"
import type { ChatView } from "./useChatView.ts"

/** The photos above a Member's message. */
const MessagePictures = ({ photos }: { readonly photos: readonly ShownPhoto[] }) => {
  const { t } = useI18n()
  return (
    <PhotoGroup
      photos={photos.map((photo, index) => ({
        ...shownSources(photo),
        label: t.chat.photoAlt(index + 1, photos.length)
      }))}
      labels={{ ...t.chat.viewer, close: t.close }}
    />
  )
}

/** What was said in the open thread, with its loading and failed states. */
export const Transcript = ({ view }: { readonly view: ChatView }) => {
  const { t, locale } = useI18n()
  const { history, conversation, threadId, open, retry, streaming } = view.session
  return (
    <>
      {/* Says once that the chef is at work; the changing lines are not announced. */}
      <p role="status" className="sr-only">
        {streaming ? t.chat.thinking.announce : ""}
      </p>
      {history === "loading" ? (
        <div role="status" aria-label={t.loading} className="flex flex-col gap-3">
          <Skeleton className="h-10 w-2/3 self-end rounded-tall" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      ) : null}
      {history === "failed" && threadId !== undefined ? (
        <div role="alert" className="flex flex-col items-center gap-3 py-10 dense:my-auto">
          <p className="text-callout text-danger">{t.chat.historyFailed}</p>
          <Button
            variant="secondary"
            icon={RotateCcw}
            onClick={() => {
              open(threadId)
            }}
          >
            {t.tryAgain}
          </Button>
        </div>
      ) : null}
      {conversation.map((entry, index) => (
        <div key={entry.key} id={`chat-entry-${String(entry.key)}`} className="scroll-mt-20 dense:scroll-mt-4">
          {entry._tag === "Member" ? (
            <div className="flex flex-col gap-2">
              <UserMessage
                text={entry.text}
                {...(entry.photos.length === 0 ? {} : { photos: <MessagePictures photos={entry.photos} /> })}
              />
              {entry.delivery === "sent" ? null : (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <p role="alert" className="text-footnote text-danger">
                    {t.chat.notSent[entry.delivery]}
                  </p>
                  <Button
                    variant="secondary"
                    icon={RotateCcw}
                    disabled={streaming}
                    onClick={() => {
                      retry(entry.key, entry.text, entry.photos, locale)
                    }}
                  >
                    {t.chat.retry}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <TurnView turnKey={entry.key} turn={entry.turn} latest={index === conversation.length - 1} />
          )}
        </div>
      ))}
    </>
  )
}

/** Opens the browser's own chooser or camera, and hands over what was taken. */
const PhotoInput = ({
  input,
  camera,
  onFiles
}: {
  readonly input: RefObject<HTMLInputElement | null>
  readonly camera: boolean
  readonly onFiles: (files: readonly File[]) => void
}) => (
  <input
    ref={input}
    type="file"
    accept="image/*"
    {...(camera ? { capture: "environment" as const } : { multiple: true })}
    hidden
    onChange={(event: ChangeEvent<HTMLInputElement>) => {
      onFiles([...(event.target.files ?? [])])
    }}
  />
)

const choose = (input: RefObject<HTMLInputElement | null>) => {
  const field = input.current
  if (field === null) return
  // Emptied first, so that choosing the same file again counts as a change.
  field.value = ""
  field.click()
}

/** The composer, or why there is none. */
export const ChatInput = ({ view }: { readonly view: ChatView }) => {
  const { t } = useI18n()
  const { drafts } = view.session
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.read(view.draftKey))
  const photos = useSyncExternalStore(drafts.subscribe, () => drafts.photos(view.draftKey))
  const addPhotos = useAddPhotos(view)
  const camera = useRef<HTMLInputElement>(null)
  const library = useRef<HTMLInputElement>(null)
  // A device without touch has no camera a file field can open.
  const touch = window.matchMedia("(any-pointer: coarse)").matches
  return view.readOnly ? (
    <p className="glass glass-rim nest-control-1.5 px-4 py-3 text-center text-footnote text-text-muted shadow-floating">
      {t.chat.readOnly}
    </p>
  ) : (
    <>
      <Composer
        value={draft}
        onValueChange={(text) => {
          drafts.write(view.draftKey, text)
        }}
        onSend={(text) => {
          view.send(text, readyPhotos(photos))
        }}
        label={t.chat.composerLabel}
        placeholder={t.chat.composerPlaceholder}
        sendLabel={t.chat.send}
        attachLabel={t.chat.attach}
        attachments={[
          ...(touch
            ? [
                {
                  label: t.chat.camera,
                  icon: Camera,
                  onSelect: () => {
                    choose(camera)
                  }
                }
              ]
            : []),
          {
            label: t.chat.photos,
            icon: Image,
            onSelect: () => {
              choose(library)
            }
          },
          {
            label: t.chat.importTitle,
            icon: Link,
            onSelect: () => {
              view.setImporting(true)
            }
          }
        ]}
        photos={photos.map((photo, index) => ({
          key: photo.key,
          url: photo._tag === "Ready" ? photo.url : undefined,
          label: photo._tag === "Ready" ? t.chat.photoAlt(index + 1, photos.length) : t.chat.preparingPhoto,
          removeLabel: t.chat.removePhoto(index + 1)
        }))}
        onRemovePhoto={(key) => {
          drafts.settlePhoto(key, undefined)
        }}
        onPasteImages={addPhotos}
        streaming={view.session.streaming}
        stopLabel={t.chat.stop}
        onStop={view.session.stop}
      />
      {touch ? <PhotoInput input={camera} camera onFiles={addPhotos} /> : null}
      <PhotoInput input={library} camera={false} onFiles={addPhotos} />
    </>
  )
}

export const ChatImport = ({ view }: { readonly view: ChatView }) => (
  <ImportSheet
    open={view.importing && !view.readOnly}
    onClose={() => {
      view.setImporting(false)
    }}
    onImport={(message) => {
      view.setImporting(false)
      view.send(message)
    }}
  />
)
