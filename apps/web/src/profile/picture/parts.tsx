import { Button, CloudOff, Icon, TriangleAlert, type ButtonProps } from "@refood/ui"
import { useRef, type ReactNode, type Ref } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import type { Editor } from "./editor.ts"
import type { PictureEditor } from "./usePictureEditor.ts"

/** Every image type, so an HEIC file can be chosen and either converted or explained. */
const accepted = "image/*,.heic,.heif"

export type FileButtonProps = Omit<ButtonProps, "onClick" | "ref"> & {
  readonly onFile: (file: File) => void
  /** Asks a phone for its camera. */
  readonly camera?: boolean
  readonly ref?: Ref<HTMLButtonElement>
}

/** A button that opens the system's picker. */
export const FileButton = ({ onFile, camera = false, ...button }: FileButtonProps) => {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button
        {...button}
        onClick={() => {
          input.current?.click()
        }}
      />
      <input
        ref={input}
        type="file"
        accept={accepted}
        {...(camera ? { capture: "user" as const } : {})}
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={(event) => {
          const chosen = event.currentTarget
          const file = chosen.files?.[0]
          // The same file can then be picked again.
          chosen.value = ""
          if (file !== undefined) onFile(file)
        }}
      />
    </>
  )
}

/** What stands in the way just now, if anything, in words. */
const trouble = (editor: Editor, t: ReturnType<typeof useI18n>["t"]): string | undefined => {
  const words = t.profile.picture
  switch (editor._tag) {
    case "Closed":
    case "Opening":
      return undefined
    case "Choosing": {
      if (editor.removal === "failed") return words.removeFailed
      switch (editor.problem) {
        case undefined:
          return undefined
        case "heic":
          return words.heic
        case "tooLarge":
          return words.tooLarge
        case "unreadable":
          return words.unreadable
      }
      return undefined
    }
    case "Cropping": {
      if (editor.saving._tag !== "Failed") return undefined
      switch (editor.saving.reason) {
        case "refused":
          return words.refused
        case "tooLarge":
          return words.tooLarge
        case "failed":
          return words.saveFailed
      }
    }
  }
}

const Line = ({ tone, children }: { readonly tone: "danger" | "muted"; readonly children: ReactNode }) => (
  <p className={`flex items-start gap-2 text-footnote ${tone === "danger" ? "text-danger" : "text-text-muted"}`}>
    <Icon icon={tone === "danger" ? TriangleAlert : CloudOff} size={16} className="mt-0.5 shrink-0" />
    <span>{children}</span>
  </p>
)

/** Failures and being offline, announced as they happen. */
export const Status = ({ model }: { readonly model: PictureEditor }) => {
  const { t } = useI18n()
  const message = trouble(model.editor, t)
  return (
    <div role="status" className="flex flex-col gap-2 empty:hidden">
      {message === undefined ? null : <Line tone="danger">{message}</Line>}
      {model.online ? null : <Line tone="muted">{t.profile.picture.offline}</Line>}
    </div>
  )
}

/** Busy buttons stay focusable, so the keyboard is not thrown out of the dialog. */
export const busyClass = "aria-disabled:cursor-default aria-disabled:opacity-40"
