import { ArrowLeft, Button, IconButton, ListGroup, ListRow, Plus, Search, TextField, TopBar, Trash2 } from "@refood/ui"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { Failed, FilterChips, LibraryAdd, LibraryBody, Loading } from "./libraryParts.tsx"
import { useTrash, type Library } from "./useLibrary.ts"

const gridClass = "grid grid-cols-2 gap-x-3 gap-y-5 px-4 pb-8 sm:grid-cols-3"

export const TrashPhone = ({ onBack }: { readonly onBack: () => void }) => {
  const { t } = useI18n()
  const { deleted, restore } = useTrash()
  const words = t.kitchen.library

  const body = () => {
    switch (deleted.state._tag) {
      case "Loading":
        return <Loading className={gridClass} />
      case "Failed":
        return <Failed failure={deleted.state.error} onRetry={deleted.reload} />
      case "Ready":
        return deleted.state.value.length === 0 ? (
          <EmptyState icon={Trash2} title={words.trashEmptyTitle} hint={words.trashEmptyHint} />
        ) : (
          <ListGroup className="px-4">
            {deleted.state.value.map((recipe) => (
              <ListRow
                key={recipe.id}
                title={recipe.content.title}
                trailing={
                  <Button
                    variant="secondary"
                    aria-label={words.restoreNamed(recipe.content.title)}
                    onClick={() => {
                      restore(recipe)
                    }}
                  >
                    {words.restore}
                  </Button>
                }
              />
            ))}
          </ListGroup>
        )
    }
  }

  return (
    <div>
      <TopBar
        title={words.trashTitle}
        leading={<IconButton icon={ArrowLeft} label={t.kitchen.recipe.back} onClick={onBack} />}
      />
      {body()}
    </div>
  )
}

export const LibraryPhone = ({ library }: { readonly library: Library }) => {
  const { t } = useI18n()
  const words = t.kitchen.library
  return (
    <div>
      <TopBar
        large
        title={t.recipes.title}
        trailing={
          <>
            <IconButton icon={Trash2} label={words.trash} onClick={library.openTrash} />
            <IconButton
              icon={Plus}
              label={words.add}
              variant="primary"
              onClick={() => {
                library.setAdding(true)
              }}
            />
          </>
        }
      />
      <div className="flex flex-col gap-3 pt-3 pb-4">
        <div className="px-4">
          <TextField
            type="search"
            label={words.searchLabel}
            labelVisible={false}
            placeholder={words.searchLabel}
            leadingIcon={Search}
            maxLength={200}
            value={library.query}
            onValueChange={library.type}
          />
        </div>
        <FilterChips library={library} className="flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]" />
        {library.job === undefined || library.adding ? null : (
          <div className="px-4">
            <Button
              variant="secondary"
              fullWidth
              onClick={() => {
                library.setAdding(true)
              }}
            >
              {words.resumeImport}
            </Button>
          </div>
        )}
      </div>
      <LibraryBody library={library} className={gridClass} />
      <LibraryAdd library={library} />
    </div>
  )
}
