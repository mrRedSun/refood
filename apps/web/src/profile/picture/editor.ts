import { centredCrop, clampCrop, type Crop } from "./crop.ts"
import type { Photo, PhotoUnopened } from "./photo.ts"

/** How far the save of a cropped photo is. */
export type Saving =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Saving" }
  | { readonly _tag: "Failed"; readonly reason: "refused" | "tooLarge" | "failed" }

export type Removal = "idle" | "removing" | "failed"

/** The picture sheet, in each of its states. */
export type Editor =
  | { readonly _tag: "Closed" }
  | { readonly _tag: "Choosing"; readonly removal: Removal; readonly problem?: PhotoUnopened["problem"] }
  | { readonly _tag: "Opening" }
  | { readonly _tag: "Cropping"; readonly photo: Photo; readonly crop: Crop; readonly saving: Saving }

export type EditorAction =
  | { readonly _tag: "Opened" }
  | { readonly _tag: "Closed" }
  | { readonly _tag: "Picked" }
  | { readonly _tag: "Read"; readonly photo: Photo }
  | { readonly _tag: "Unreadable"; readonly problem: PhotoUnopened["problem"] }
  | { readonly _tag: "Cropped"; readonly crop: (current: Crop) => Crop }
  | { readonly _tag: "Saving" }
  | { readonly _tag: "SaveFailed"; readonly reason: "refused" | "tooLarge" | "failed" }
  | { readonly _tag: "Removing" }
  | { readonly _tag: "RemoveFailed" }

export const closedEditor: Editor = { _tag: "Closed" }

const choosing: Editor = { _tag: "Choosing", removal: "idle" }

/** An answer that arrives after the sheet was closed is dropped, so it never reopens by itself. */
export const editorReducer = (state: Editor, action: EditorAction): Editor => {
  if (action._tag === "Opened") return choosing
  if (state._tag === "Closed" || action._tag === "Closed") return closedEditor
  switch (action._tag) {
    case "Picked":
      return { _tag: "Opening" }
    case "Read":
      return state._tag === "Opening"
        ? { _tag: "Cropping", photo: action.photo, crop: centredCrop(action.photo.size), saving: { _tag: "Idle" } }
        : state
    case "Unreadable":
      return { ...choosing, problem: action.problem }
    case "Cropped":
      // The photo stays put while it is being saved.
      return state._tag === "Cropping" && state.saving._tag !== "Saving"
        ? { ...state, crop: clampCrop(state.photo.size, action.crop(state.crop)), saving: { _tag: "Idle" } }
        : state
    case "Saving":
      return state._tag === "Cropping" ? { ...state, saving: { _tag: "Saving" } } : state
    case "SaveFailed":
      return state._tag === "Cropping" ? { ...state, saving: { _tag: "Failed", reason: action.reason } } : state
    case "Removing":
      return state._tag === "Choosing" ? { _tag: "Choosing", removal: "removing" } : state
    case "RemoveFailed":
      return state._tag === "Choosing" ? { _tag: "Choosing", removal: "failed" } : state
  }
}
