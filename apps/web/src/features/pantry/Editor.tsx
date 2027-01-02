import { HomeMadeDetail } from "./HomeMadeDetail.tsx"
import { ItemForm } from "./ItemForm.tsx"
import { UseInMeal } from "./UseInMeal.tsx"
import type { Editor, PantryView } from "./usePantryView.ts"
import type { Dictionary } from "../../i18n/dictionary.ts"

export type OpenEditor = Exclude<Editor, { readonly _tag: "Closed" }>

export const editorTitle = (editor: OpenEditor, t: Dictionary): string => {
  switch (editor._tag) {
    case "New":
      return t.pantry.newTitle
    case "Edit":
      return t.pantry.editTitle
    case "Detail":
      return editor.item.name
    case "Use":
      return t.pantry.home.useInMeal
  }
}

/** Tells one opening from another, so each starts fresh. */
export const editorKey = (editor: OpenEditor): string =>
  editor._tag === "New" ? "new" : `${editor._tag}:${editor.item.id}`

/** What is beside the list on a desktop, or in the sheet on a phone. */
export const EditorBody = ({ editor, view }: { readonly editor: OpenEditor; readonly view: PantryView }) => {
  switch (editor._tag) {
    case "New":
      return <ItemForm item={undefined} view={view} />
    case "Edit":
      return <ItemForm item={editor.item} view={view} />
    case "Detail":
      return <HomeMadeDetail item={editor.item} view={view} />
    case "Use":
      return <UseInMeal item={editor.item} view={view} />
  }
}
