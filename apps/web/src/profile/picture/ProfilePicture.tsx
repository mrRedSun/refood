import type { SignedInMember } from "@refood/domain"
import { Avatar, Camera, Icon } from "@refood/ui"
import { useEffect } from "react"
import { useLayout } from "../../app/layout.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { PictureSheetDesktop } from "./PictureSheetDesktop.tsx"
import { PictureSheetPhone } from "./PictureSheetPhone.tsx"
import { usePictures } from "./Pictures.tsx"
import { usePictureEditor } from "./usePictureEditor.ts"

/** The Member's avatar on Profile, which opens the sheet that changes it. */
export const ProfilePicture = ({ member }: { readonly member: SignedInMember }) => {
  const { t } = useI18n()
  const desktop = useLayout() === "desktop"
  const model = usePictureEditor(member)
  const { refresh } = usePictures()
  // Others may have changed theirs since the app opened.
  useEffect(refresh, [refresh])
  const label = model.picture.src === undefined ? t.profile.picture.add : t.profile.picture.change
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        onClick={model.open}
        className="group relative shrink-0 cursor-pointer rounded-full transition-transform duration-150 active:scale-[0.97]"
      >
        <Avatar name={member.displayName} size="lg" {...model.picture} />
        <span className="absolute -right-0.5 -bottom-0.5 flex size-6 items-center justify-center rounded-full border border-border bg-surface text-text shadow-raised group-hover:bg-surface-muted">
          <Icon icon={Camera} size={14} />
        </span>
      </button>
      {desktop ? <PictureSheetDesktop model={model} /> : <PictureSheetPhone model={model} />}
    </>
  )
}
