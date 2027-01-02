import type { PantryItem, PantryItemId, PantryPlace } from "@refood/domain"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { Option } from "effect"
import { useCallback, useEffect, useState } from "react"
import { useOnline } from "../../app/useOnline.ts"
import { searchItems } from "./model/list.ts"
import { shownItems } from "./model/store.ts"
import { usePantryStore } from "./PantryStore.tsx"
import { pantrySearch } from "./search.ts"
import { useMeals } from "./useMeals.ts"

export type Editor =
  | { readonly _tag: "Closed" }
  | { readonly _tag: "New" }
  | { readonly _tag: "Edit"; readonly item: PantryItem }
  /** Food made at home, shown in full, or being put into a meal. */
  | { readonly _tag: "Detail"; readonly item: PantryItem }
  | { readonly _tag: "Use"; readonly item: PantryItem }

/** What was opened. Detail and Use follow the item as it is now, so they keep only which it is. */
type Opened =
  | { readonly _tag: "Closed" }
  | { readonly _tag: "New" }
  | { readonly _tag: "Edit"; readonly item: PantryItem }
  | { readonly _tag: "Detail" | "Use"; readonly itemId: PantryItemId }

const closed: Opened = { _tag: "Closed" }

const editorFor = (opened: Opened, items: readonly PantryItem[]): Editor => {
  switch (opened._tag) {
    case "Closed":
    case "New":
    case "Edit":
      return opened
    case "Detail":
    case "Use": {
      // Food that is used up takes what showed it along.
      const item = items.find((candidate) => candidate.id === opened.itemId)
      return item === undefined ? { _tag: "Closed" } : { _tag: opened._tag, item }
    }
  }
}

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
  const [opened, setOpened] = useState<Opened>(closed)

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
  const meals = useMeals(all.some((item) => Option.isSome(item.homeMade)))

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
    meals,
    editor: editorFor(opened, all),
    add: () => {
      setStepping(undefined)
      setOpened({ _tag: "New" })
    },
    detail: (item: PantryItem) => {
      setStepping(undefined)
      setOpened({ _tag: "Detail", itemId: item.id })
    },
    use: (item: PantryItem) => {
      void settle()
      setOpened({ _tag: "Use", itemId: item.id })
    },
    edit: (item: PantryItem) => {
      setStepping(undefined)
      // The form starts from what is written, not from taps still on their way.
      void settle()
      setOpened({ _tag: "Edit", item })
    },
    close: () => {
      setOpened(closed)
    }
  }
}

export type PantryView = ReturnType<typeof usePantryView>
