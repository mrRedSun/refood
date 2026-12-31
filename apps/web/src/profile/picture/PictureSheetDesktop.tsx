import { Avatar, Button, Check, cx, Sheet, Skeleton, Trash2, Upload } from "@refood/ui"
import { useState, type DragEvent } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { CropPreview, CropStage, ZoomSlider } from "./Cropper.tsx"
import { busyClass, FileButton, Status } from "./parts.tsx"
import type { PictureEditor } from "./usePictureEditor.ts"

/** The left column: where a photo is dropped, showing the picture as it is now. */
const DropWell = ({ model }: { readonly model: PictureEditor }) => {
  const { t } = useI18n()
  const [over, setOver] = useState(false)
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setOver(false)
    const file = event.dataTransfer.files[0]
    if (file !== undefined) model.pick(file)
  }
  return (
    <div
      onDragOver={(event) => {
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => {
        setOver(false)
      }}
      onDrop={onDrop}
      className={cx(
        "flex aspect-square w-full flex-col items-center justify-center gap-4 rounded-xl border border-dashed transition-colors",
        over ? "border-accent bg-accent-soft" : "border-border-strong bg-surface-muted"
      )}
    >
      <Avatar name={model.member.displayName} size="xl" {...model.picture} />
      <p className="text-footnote text-text-muted">{t.profile.picture.dropHint}</p>
    </div>
  )
}

/**
 * The desktop's dialog: the photo on the left, at a fixed size, and what to do with it on the right,
 * with the actions on its bottom edge.
 */
export const PictureSheetDesktop = ({ model }: { readonly model: PictureEditor }) => {
  const { t } = useI18n()
  const words = t.profile.picture
  const { editor } = model
  const saving = editor._tag === "Cropping" && editor.saving._tag === "Saving"
  const removing = editor._tag === "Choosing" && editor.removal === "removing"
  return (
    <Sheet open={editor._tag !== "Closed"} onClose={model.close} title={words.title} closeLabel={t.close} wide>
      <div className="grid grid-cols-[minmax(0,22rem)_minmax(0,1fr)] gap-6 pt-1">
        {editor._tag === "Cropping" ? (
          <CropStage photo={editor.photo} crop={editor.crop} busy={saving} onCrop={model.move} />
        ) : editor._tag === "Opening" ? (
          <div role="status">
            <span className="sr-only">{words.opening}</span>
            <Skeleton className="aspect-square w-full rounded-xl" />
          </div>
        ) : (
          <DropWell model={model} />
        )}
        <div className="flex min-w-0 flex-col gap-4">
          {editor._tag === "Cropping" ? (
            <>
              <div className="flex flex-col gap-2">
                <span className="text-footnote font-medium text-text-muted">{words.preview}</span>
                <div className="flex items-end gap-3">
                  <CropPreview photo={editor.photo} crop={editor.crop} pixels={96} className="size-24" />
                  <CropPreview photo={editor.photo} crop={editor.crop} pixels={40} className="size-10" />
                  <CropPreview photo={editor.photo} crop={editor.crop} pixels={32} className="size-8" />
                </div>
              </div>
              <ZoomSlider photo={editor.photo} crop={editor.crop} busy={saving} onCrop={model.move} />
              <p className="text-footnote text-text-muted">{words.hintPointer}</p>
            </>
          ) : (
            <p className="text-callout text-text-muted">{words.intro}</p>
          )}
          <Status model={model} />
          <div className="mt-auto flex flex-wrap items-center gap-2">
            {editor._tag === "Cropping" ? (
              <>
                <Button icon={Check} aria-disabled={saving || !model.online} className={busyClass} onClick={model.save}>
                  {saving ? words.saving : words.save}
                </Button>
                <FileButton variant="secondary" onFile={model.pick} disabled={saving}>
                  {words.another}
                </FileButton>
              </>
            ) : editor._tag === "Choosing" ? (
              <>
                <FileButton icon={Upload} onFile={model.pick}>
                  {words.chooseFile}
                </FileButton>
                {model.picture.src === undefined ? null : (
                  <Button
                    variant="danger"
                    icon={Trash2}
                    aria-disabled={removing || !model.online}
                    className={busyClass}
                    onClick={model.remove}
                  >
                    {removing ? words.removing : words.remove}
                  </Button>
                )}
              </>
            ) : null}
          </div>
        </div>
      </div>
    </Sheet>
  )
}
