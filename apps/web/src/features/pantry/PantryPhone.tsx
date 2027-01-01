import { IconButton, Plus, Search, Sheet, TextField, TopBar } from "@refood/ui"
import { useI18n } from "../../i18n/I18n.tsx"
import { ItemForm } from "./ItemForm.tsx"
import { groupByPlace } from "./model/list.ts"
import { Failed, Loading, Nothing, PlaceFilter, PlaceHeading } from "./parts.tsx"
import { Rows } from "./rows.tsx"
import { TellBar } from "./TellBar.tsx"
import type { PantryView } from "./usePantryView.ts"

const Body = ({ view }: { readonly view: PantryView }) => {
  switch (view.state._tag) {
    case "Loading":
      return <Loading className="flex flex-col gap-5 px-4" />
    case "Failed":
      return <Failed view={view} />
    case "Ready": {
      const groups = groupByPlace(view.items).filter(
        (group) => group.items.length > 0 && (view.place === undefined || group.place === view.place)
      )
      return groups.length === 0 ? (
        <Nothing view={view} />
      ) : (
        <div className="flex flex-col gap-6 px-4">
          {groups.map((group) => (
            <section key={group.place} className="flex flex-col gap-2">
              <PlaceHeading place={group.place} count={group.items.length} className="px-4" />
              <Rows items={group.items} view={view} />
            </section>
          ))}
        </div>
      )
    }
  }
}

export const PantryPhone = ({ view }: { readonly view: PantryView }) => {
  const { t } = useI18n()
  const words = t.pantry
  return (
    <div className="flex min-h-[calc(100dvh-var(--nav-bottom)-var(--notice-room,0px))] flex-col">
      <TopBar
        large
        title={words.title}
        trailing={
          // Ends on the same edge as the search field and the list.
          <IconButton
            icon={Plus}
            label={words.add}
            variant="primary"
            className="mr-2"
            disabled={!view.online}
            onClick={view.add}
          />
        }
      />
      {view.total === 0 ? null : (
        <div className="flex flex-col gap-3 pt-3 pb-4">
          <div className="px-4">
            <TextField
              type="search"
              label={words.searchLabel}
              labelVisible={false}
              placeholder={words.searchLabel}
              leadingIcon={Search}
              maxLength={200}
              value={view.query}
              onValueChange={view.type}
            />
          </div>
          <PlaceFilter view={view} className="flex gap-2 overflow-x-auto px-4 py-0.5 [scrollbar-width:none]" />
        </div>
      )}
      <div className="flex-1 pb-4">
        <Body view={view} />
      </div>
      {view.state._tag === "Failed" ? null : (
        <div data-dock="" className="notice-motion sticky bottom-(--nav-bottom) z-10 px-3 pt-1 pb-2">
          {/* The list fades out behind this bar and the tabs under it. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 -bottom-(--nav-bottom) -z-10 bg-linear-to-t from-bg from-70% to-transparent"
          />
          <TellBar view={view} />
        </div>
      )}
      <Sheet
        open={view.editor._tag !== "Closed"}
        onClose={view.close}
        title={view.editor._tag === "Edit" ? words.editTitle : words.newTitle}
        closeLabel={t.close}
      >
        {view.editor._tag === "Closed" ? null : (
          <ItemForm
            key={view.editor._tag === "Edit" ? view.editor.item.id : "new"}
            item={view.editor._tag === "Edit" ? view.editor.item : undefined}
            view={view}
          />
        )}
      </Sheet>
    </div>
  )
}
