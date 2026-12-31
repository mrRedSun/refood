import type { SignedInMember } from "@refood/domain"
import { useCallback, useReducer, useRef } from "react"
import { useCall } from "../../api/useCall.ts"
import { useNotices } from "../../app/Notices.tsx"
import { useOnline } from "../../app/useOnline.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { useSession } from "../../session/Session.tsx"
import type { Crop } from "./crop.ts"
import { closedEditor, editorReducer, type Editor } from "./editor.ts"
import { cropPhoto, openPhoto } from "./photo.ts"
import { usePictures, usePictureSrc } from "./Pictures.tsx"

export interface PictureEditor {
  readonly editor: Editor
  readonly member: SignedInMember
  /** `src` of the current picture, when there is one. */
  readonly picture: { readonly src?: string }
  readonly online: boolean
  readonly open: () => void
  readonly close: () => void
  readonly pick: (file: File) => void
  readonly move: (crop: (current: Crop) => Crop) => void
  readonly save: () => void
  readonly remove: () => void
}

/** The state of the picture sheet and what its controls do, for both its compositions. */
export const usePictureEditor = (member: SignedInMember): PictureEditor => {
  const { t } = useI18n()
  const call = useCall()
  const { notify } = useNotices()
  const { markSignedOut } = useSession()
  const pictures = usePictures()
  const picture = usePictureSrc(member.id)
  const online = useOnline()
  const [editor, dispatch] = useReducer(editorReducer, closedEditor)
  // Only the photo picked last is shown, however long an earlier one takes to open.
  const picked = useRef(0)

  const open = useCallback(() => {
    dispatch({ _tag: "Opened" })
  }, [])
  const close = useCallback(() => {
    picked.current += 1
    dispatch({ _tag: "Closed" })
  }, [])
  const move = useCallback((crop: (current: Crop) => Crop) => {
    dispatch({ _tag: "Cropped", crop })
  }, [])

  const pick = (file: File) => {
    picked.current += 1
    const turn = picked.current
    dispatch({ _tag: "Picked" })
    void call(openPhoto(file)).then((outcome) => {
      if (picked.current !== turn) return
      switch (outcome._tag) {
        case "Ok":
          dispatch({ _tag: "Read", photo: outcome.value })
          return
        case "Err":
          dispatch({
            _tag: "Unreadable",
            problem: outcome.error._tag === "PhotoUnopened" ? outcome.error.problem : "unreadable"
          })
          return
        case "Interrupted":
          return
      }
    })
  }

  const save = () => {
    if (editor._tag !== "Cropping" || editor.saving._tag === "Saving" || !online) return
    const turn = picked.current
    const failed = (reason: "refused" | "tooLarge" | "failed") => {
      if (picked.current === turn) dispatch({ _tag: "SaveFailed", reason })
      // The sheet was closed meanwhile, so the Member hears it from the app.
      else notify(t.profile.picture.saveFailed)
    }
    dispatch({ _tag: "Saving" })
    void call(cropPhoto(editor.photo, editor.crop)).then(async (cropped) => {
      if (cropped._tag !== "Ok") {
        failed("failed")
        return
      }
      const outcome = await pictures.upload(cropped.value)
      switch (outcome._tag) {
        case "Ok":
          if (picked.current === turn) close()
          notify(t.profile.picture.saved)
          return
        case "Err":
          if (outcome.error._tag === "SignInRequired") markSignedOut()
          else if (outcome.error._tag === "PictureRefused") {
            failed(outcome.error.reason === "tooLarge" ? "tooLarge" : "refused")
          } else failed("failed")
          return
        case "Interrupted":
          return
      }
    })
  }

  const remove = () => {
    if (editor._tag !== "Choosing" || editor.removal === "removing" || !online) return
    dispatch({ _tag: "Removing" })
    const turn = picked.current
    void pictures.remove(member.id).then((outcome) => {
      switch (outcome._tag) {
        case "Ok":
          if (picked.current === turn) close()
          notify(t.profile.picture.removed)
          return
        case "Err":
          if (outcome.error._tag === "SignInRequired") markSignedOut()
          else if (picked.current === turn) dispatch({ _tag: "RemoveFailed" })
          else notify(t.profile.picture.removeFailed)
          return
        case "Interrupted":
          return
      }
    })
  }

  return { editor, member, picture, online, open, close, pick, move, save, remove }
}
