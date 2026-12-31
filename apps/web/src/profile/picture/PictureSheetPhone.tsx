import { Avatar, Button, Camera, Check, Image, Sheet, Skeleton, Trash2 } from "@refood/ui"
import { useI18n } from "../../i18n/I18n.tsx"
import { CropPreview, CropStage, ZoomSlider } from "./Cropper.tsx"
import { busyClass, FileButton, Status } from "./parts.tsx"
import type { PictureEditor } from "./usePictureEditor.ts"

const Choosing = ({ model }: { readonly model: PictureEditor }) => {
  const { t } = useI18n()
  const words = t.profile.picture
  const removing = model.editor._tag === "Choosing" && model.editor.removal === "removing"
  return (
    <div className="flex flex-col gap-5 py-2">
      <div className="flex items-center gap-4">
        <Avatar name={model.member.displayName} size="xl" {...model.picture} />
        <p className="text-callout text-text-muted">{words.intro}</p>
      </div>
      <Status model={model} />
      <div className="flex flex-col gap-2">
        <FileButton camera size="lg" fullWidth icon={Camera} onFile={model.pick}>
          {words.takePhoto}
        </FileButton>
        <FileButton variant="secondary" size="lg" fullWidth icon={Image} onFile={model.pick}>
          {words.library}
        </FileButton>
        {model.picture.src === undefined ? null : (
          <Button
            variant="danger"
            fullWidth
            icon={Trash2}
            aria-disabled={removing || !model.online}
            className={busyClass}
            onClick={model.remove}
          >
            {removing ? words.removing : words.remove}
          </Button>
        )}
      </div>
    </div>
  )
}

/** The phone's picture sheet: choose a source, then place the photo with a thumb. */
export const PictureSheetPhone = ({ model }: { readonly model: PictureEditor }) => {
  const { t } = useI18n()
  const words = t.profile.picture
  const { editor } = model
  const saving = editor._tag === "Cropping" && editor.saving._tag === "Saving"
  return (
    <Sheet
      open={editor._tag !== "Closed"}
      onClose={model.close}
      title={words.title}
      closeLabel={t.close}
      {...(editor._tag === "Cropping"
        ? {
            footer: (
              <div className="flex gap-2">
                <FileButton variant="secondary" size="lg" onFile={model.pick} disabled={saving}>
                  {words.another}
                </FileButton>
                <Button
                  size="lg"
                  icon={Check}
                  aria-disabled={saving || !model.online}
                  className={`flex-1 ${busyClass}`}
                  onClick={model.save}
                >
                  {saving ? words.saving : words.save}
                </Button>
              </div>
            )
          }
        : {})}
    >
      {editor._tag === "Choosing" ? <Choosing model={model} /> : null}
      {editor._tag === "Opening" ? (
        <div role="status" className="py-2">
          <span className="sr-only">{words.opening}</span>
          <Skeleton className="aspect-square w-full rounded-xl" />
        </div>
      ) : null}
      {editor._tag === "Cropping" ? (
        <div className="flex flex-col gap-3 py-2">
          {/* On a short screen the stage gives up width, so the slider and Save stay in view. */}
          <div className="w-full max-w-[46dvh]">
            <CropStage photo={editor.photo} crop={editor.crop} busy={saving} onCrop={model.move} />
          </div>
          <ZoomSlider photo={editor.photo} crop={editor.crop} busy={saving} onCrop={model.move} />
          <div className="flex items-center gap-3">
            <CropPreview photo={editor.photo} crop={editor.crop} pixels={40} className="size-10" />
            <p className="text-footnote text-text-muted">{words.hintTouch}</p>
          </div>
          <Status model={model} />
        </div>
      ) : null}
    </Sheet>
  )
}
