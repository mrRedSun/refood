import { Effect, Option } from "effect"
import { useDeferredValue, useEffect, useMemo, useState } from "react"
import { useCall } from "../../../api/useCall.ts"
import { useRemote } from "../../../api/useRemote.ts"
import { useNotices } from "../../../app/Notices.tsx"
import { useKept } from "../../../app/transitions/kept.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { recipeCalls, type RecipeRecord } from "../api/RecipeApi.ts"
import { toggleFilter, type LibraryFilter } from "../model/library.ts"
import type { LibraryScreenProps } from "./LibraryScreen.tsx"
import { failureText } from "./shared.tsx"

/** The library's search, filters and Add dialog, whichever way it is laid out. */
export const useLibrary = ({ search, onSearch, onOpen }: LibraryScreenProps) => {
  // The field holds what is typed and the URL follows, so the cursor never waits for the router.
  const [query, setQuery] = useState(search.q ?? "")
  const deferred = useDeferredValue(query.trim())
  // The list carries the search it was read for: while the next one is on its way, `state` still holds
  // the last one's.
  const request = useMemo(
    () => recipeCalls.list(deferred).pipe(Effect.map((records) => ({ query: deferred, records }))),
    [deferred]
  )
  const kept = useKept()
  const before = kept?.libraries.get(deferred)
  const { state: read, reload } = useRemote(
    request,
    before === undefined ? undefined : { query: deferred, records: before }
  )
  useEffect(() => {
    if (read._tag === "Ready") kept?.libraries.set(read.value.query, read.value.records)
  }, [kept, read])
  const state = read._tag === "Ready" ? { _tag: read._tag, value: read.value.records } : read
  const filters = search.filters ?? []
  // A job in the URL, after a reload or from a shared link, opens on its progress.
  const [adding, setAdding] = useState(search.job !== undefined)

  return {
    state,
    reload,
    query,
    filters,
    narrowed: query.trim() !== "" || filters.length > 0,
    job: search.job,
    adding,
    setAdding,
    onOpen,
    type: (q: string) => {
      setQuery(q)
      onSearch({ ...search, q })
    },
    clear: () => {
      setQuery("")
      onSearch({})
    },
    toggle: (filter: LibraryFilter, on: boolean) => {
      onSearch({ ...search, filters: toggleFilter(filters, filter, on) })
    },
    openTrash: () => {
      onSearch({ view: "trash" })
    },
    follow: (job: LibraryScreenProps["search"]["job"] | undefined) => {
      const rest: { -readonly [Key in keyof LibraryScreenProps["search"]]: LibraryScreenProps["search"][Key] } = {
        ...search
      }
      delete rest.job
      onSearch(
        Option.match(Option.fromUndefinedOr(job), { onNone: () => rest, onSome: (id) => ({ ...rest, job: id }) })
      )
    },
    done: (id: Parameters<LibraryScreenProps["onOpen"]>[0]) => {
      setAdding(false)
      onOpen(id)
    }
  }
}

export type Library = ReturnType<typeof useLibrary>

/** The deleted Recipes, with a way to bring each back. */
export const useTrash = () => {
  const { t } = useI18n()
  const call = useCall()
  const { notify } = useNotices()
  const deleted = useRemote(recipeCalls.listDeleted)

  const restore = (recipe: RecipeRecord) => {
    void call(recipeCalls.undelete(recipe.id, recipe.version)).then((outcome) => {
      if (outcome._tag === "Ok") {
        notify(t.kitchen.library.restored)
        deleted.reload()
      } else if (outcome._tag === "Err") {
        notify(failureText(t, outcome.error))
        deleted.reload()
      }
    })
  }

  return { deleted, restore }
}
