import type { ImportJobId, RecipeId } from "@refood/domain"
import { useLayout } from "../../../app/layout.tsx"
import type { LibraryFilter } from "../model/library.ts"
import { LibraryDesktop, TrashDesktop } from "./LibraryDesktop.tsx"
import { LibraryPhone, TrashPhone } from "./LibraryPhone.tsx"
import { useLibrary } from "./useLibrary.ts"

export interface LibrarySearch {
  readonly q?: string
  readonly filters?: readonly LibraryFilter[]
  readonly view?: "trash"
  readonly job?: ImportJobId
}

export interface LibraryScreenProps {
  readonly search: LibrarySearch
  readonly onSearch: (search: LibrarySearch) => void
  readonly onOpen: (id: RecipeId) => void
}

const Recipes = (props: LibraryScreenProps) => {
  const library = useLibrary(props)
  return useLayout() === "desktop" ? <LibraryDesktop library={library} /> : <LibraryPhone library={library} />
}

export const LibraryScreen = (props: LibraryScreenProps) => {
  const desktop = useLayout() === "desktop"
  if (props.search.view !== "trash") return <Recipes {...props} />
  const back = () => {
    props.onSearch({})
  }
  return desktop ? <TrashDesktop onBack={back} /> : <TrashPhone onBack={back} />
}
