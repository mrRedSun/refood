import { PantryPlace } from "@refood/domain"
import { Button, IconButton, Plus, Search, TextField, useSpring, X } from "@refood/ui"
import { motion } from "motion/react"
import { useEffect, useRef } from "react"
import { DesktopScreen, Toolbar } from "../../components/Toolbar.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { ItemForm } from "./ItemForm.tsx"
import { groupByPlace } from "./model/list.ts"
import { Failed, Loading, Nothing, PlaceFilter, PlaceHeading } from "./parts.tsx"
import { Rows } from "./rows.tsx"
import { TellBar } from "./TellBar.tsx"
import type { PantryView } from "./usePantryView.ts"

/** The places side by side; one place alone flows into as many columns as fit. */
const Columns = ({ view }: { readonly view: PantryView }) => {
  const { t } = useI18n()
  const groups = groupByPlace(view.items)
  switch (view.state._tag) {
    case "Loading":
      return <Loading className="grid grid-cols-2 items-start gap-4 p-5 @[66rem]:grid-cols-4" />
    case "Failed":
      return <Failed view={view} />
    case "Ready": {
      if (view.total === 0 || view.items.length === 0) return <Nothing view={view} />
      if (view.place !== undefined) {
        const group = groups.find((candidate) => candidate.place === view.place)
        if (group === undefined || group.items.length === 0) return <Nothing view={view} />
        return (
          <section className="flex flex-col gap-2 p-5">
            <PlaceHeading place={group.place} count={group.items.length} className="justify-start px-3" />
            <Rows items={group.items} view={view} columns />
          </section>
        )
      }
      return (
        <div className="grid grid-cols-2 items-start gap-4 p-5 @[66rem]:grid-cols-4">
          {PantryPlace.literals.map((place) => {
            const items = groups.find((group) => group.place === place)?.items ?? []
            return (
              <section key={place} className="flex min-w-0 flex-col gap-2">
                <PlaceHeading place={place} count={items.length} className="px-3" />
                {items.length === 0 ? (
                  <p className="rounded-control border border-dashed border-border px-3 py-2 text-callout text-text-muted">
                    {t.pantry.emptyPlace}
                  </p>
                ) : (
                  <Rows items={items} view={view} />
                )}
              </section>
            )
          })}
        </div>
      )
    }
  }
}

/** The form beside the columns, which stay in use while it is open. */
const Panel = ({ view }: { readonly view: PantryView }) => {
  const { t } = useI18n()
  const { reduced, transition } = useSpring("layout")
  const panel = useRef<HTMLElement>(null)
  const { editor, close } = view
  const key = editor._tag === "Edit" ? editor.item.id : editor._tag === "New" ? "new" : undefined
  const title = editor._tag === "Edit" ? t.pantry.editTitle : t.pantry.newTitle

  // The focus goes into the form, and back to what opened it once the panel is closed.
  const opener = useRef<Element | null>(null)
  useEffect(() => {
    opener.current = document.activeElement
    return () => {
      const back = opener.current
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    panel.current?.querySelector("input")?.focus()
  }, [key])

  if (editor._tag === "Closed") return null
  return (
    <motion.aside
      ref={panel}
      aria-label={title}
      initial={reduced ? { opacity: 0 } : { opacity: 0, x: 24 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, x: 0 }}
      transition={transition}
      onKeyDown={(event) => {
        if (event.key === "Escape") close()
      }}
      className="flex w-72 shrink-0 flex-col overflow-y-auto border-l border-border bg-bg 2xl:w-96"
    >
      <div className="flex items-center gap-2 py-3 pr-3 pl-5">
        <h2 className="min-w-0 flex-1 truncate text-headline text-text">{title}</h2>
        <IconButton icon={X} label={t.close} onClick={close} />
      </div>
      <div className="px-5 pb-5">
        <ItemForm key={key} item={editor._tag === "Edit" ? editor.item : undefined} view={view} />
      </div>
    </motion.aside>
  )
}

export const PantryDesktop = ({ view }: { readonly view: PantryView }) => {
  const { t } = useI18n()
  const words = t.pantry
  return (
    <DesktopScreen
      toolbar={
        <Toolbar title={words.title}>
          <TextField
            type="search"
            className="w-56 2xl:w-80"
            label={words.searchLabel}
            labelVisible={false}
            placeholder={words.searchLabel}
            leadingIcon={Search}
            maxLength={200}
            value={view.query}
            onValueChange={view.type}
          />
          <PlaceFilter view={view} className="flex flex-wrap gap-1.5" />
          <Button className="ml-auto" icon={Plus} disabled={!view.online} onClick={view.add}>
            {words.add}
          </Button>
        </Toolbar>
      }
    >
      <div className="flex min-h-0 flex-1">
        <div className="@container flex min-w-0 flex-1 scroll-pb-28 flex-col overflow-y-auto has-[[data-dock]:focus-within]:scroll-pb-0">
          <Columns view={view} />
          {/* As wide as two of the four columns, so its edges are theirs. */}
          {view.state._tag === "Failed" ? null : (
            <div
              data-dock=""
              className="sticky bottom-0 z-10 mt-auto w-full px-5 pt-1 pb-4 @[66rem]:w-[calc(50%+0.75rem)]"
            >
              <TellBar view={view} />
            </div>
          )}
        </div>
        {view.editor._tag === "Closed" ? null : <Panel view={view} />}
      </div>
    </DesktopScreen>
  )
}
