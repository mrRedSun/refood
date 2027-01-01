import type { PantryItem, PantryItemId, PantryPlace } from "@refood/domain"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useCallback, useEffect, useState } from "react"
import { useOnline } from "../../app/useOnline.ts"
import { searchItems } from "./model/list.ts"
import { shownItems } from "./model/store.ts"
import { usePantryStore } from "./PantryStore.tsx"
import { pantrySearch } from "./search.ts"

export type Editor =
  { readonly _tag: "Closed" } | { readonly _tag: "New" } | { readonly _tag: "Edit"; readonly item: PantryItem }

const closed: Editor = { _tag: "Closed" }

/** What both compositions of the Pantry show and do. */
export const usePantryView = () => {
  const store = usePantryStore()
  const { refresh, noticed, settle } = store
  const search = pantrySearch(useSearch({ strict: false }))
  const navigate = useNavigate()
  const online = useOnline()
  /** What is typed; the URL follows it. */
  const [query, setQuery] = useState(search.q ?? "")
  /** The item whose plus and minus are out. */
  const [stepping, setStepping] = useState<PantryItemId | undefined>(undefined)
  const [editor, setEditor] = useState<Editor>(closed)

  useEffect(() => {
    refresh()
    // Taps still being collected are sent when the Member leaves the tab.
    return () => {
      void settle()
    }
  }, [refresh, settle])

  // Long enough to be seen.
  useEffect(() => {
    if (store.state.fresh.size === 0) return
    const timer = window.setTimeout(noticed, 2000)
    return () => {
      window.clearTimeout(timer)
    }
  }, [store.state.fresh, noticed])

  const show = useCallback(
    (q: string, place: PantryPlace | undefined) => {
      void navigate({
        to: "/pantry",
        search: pantrySearch({ q, place }),
        replace: true
      })
    },
    [navigate]
  )

  const all = shownItems(store.state)
  const items = searchItems(all, query)

  return {
    store,
    online,
    state: store.state.items,
    /** Every item, whatever is searched for or filtered out. */
    all,
    total: all.length,
    items,
    query,
    place: search.place,
    narrowed: query.trim() !== "" || search.place !== undefined,
    type: (next: string) => {
      setQuery(next)
      show(next, search.place)
    },
    filter: (place: PantryPlace | undefined) => {
      show(query, place)
    },
    clear: () => {
      setQuery("")
      show("", undefined)
    },
    stepping,
    setStepping,
    editor,
    add: () => {
      setStepping(undefined)
      setEditor({ _tag: "New" })
    },
    edit: (item: PantryItem) => {
      setStepping(undefined)
      // The form starts from what is written, not from taps still on their way.
      void settle()
      setEditor({ _tag: "Edit", item })
    },
    close: () => {
      setEditor(closed)
    }
  }
}

export type PantryView = ReturnType<typeof usePantryView>
