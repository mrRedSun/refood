import { ArrowLeft, Button, ChefHat, Icon, Plus, Search, TextField, Trash2 } from "@refood/ui"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { DesktopScreen, Toolbar } from "../../../components/Toolbar.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { Failed, FilterChips, LibraryAdd, LibraryBody, Loading } from "./libraryParts.tsx"
import { useTrash, type Library } from "./useLibrary.ts"

const gridClass =
  "grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] content-start gap-x-4 gap-y-6 p-5 2xl:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]"

export const TrashDesktop = ({ onBack }: { readonly onBack: () => void }) => {
  const { t } = useI18n()
  const { deleted, restore } = useTrash()
  const words = t.kitchen.library
  const listClass = "grid grid-cols-[repeat(auto-fill,minmax(22rem,1fr))] content-start gap-2 p-5"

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
          <ul className={listClass}>
            {deleted.state.value.map((recipe) => (
              <li
                key={recipe.id}
                className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2 shadow-card"
              >
                <span className="text-text-muted">
                  <Icon icon={ChefHat} size={18} />
                </span>
                <span className="min-w-0 flex-1 text-callout text-text">{recipe.content.title}</span>
                <Button
                  variant="secondary"
                  aria-label={words.restoreNamed(recipe.content.title)}
                  onClick={() => {
                    restore(recipe)
                  }}
                >
                  {words.restore}
                </Button>
              </li>
            ))}
          </ul>
        )
    }
  }

  return (
    <DesktopScreen
      body="flow"
      toolbar={
        <Toolbar
          title={words.trashTitle}
          leading={
            <Button variant="ghost" icon={ArrowLeft} onClick={onBack}>
              {t.recipes.title}
            </Button>
          }
        />
      }
    >
      {body()}
    </DesktopScreen>
  )
}

export const LibraryDesktop = ({ library }: { readonly library: Library }) => {
  const { t } = useI18n()
  const words = t.kitchen.library
  return (
    <DesktopScreen
      body="flow"
      toolbar={
        <Toolbar title={t.recipes.title}>
          <TextField
            type="search"
            className="w-56 2xl:w-80"
            label={words.searchLabel}
            labelVisible={false}
            placeholder={words.searchLabel}
            leadingIcon={Search}
            maxLength={200}
            value={library.query}
            onValueChange={library.type}
          />
          <FilterChips library={library} className="flex flex-wrap gap-1.5" />
          <div className="ml-auto flex items-center gap-2">
            {library.job === undefined || library.adding ? null : (
              <Button
                variant="secondary"
                onClick={() => {
                  library.setAdding(true)
                }}
              >
                {words.resumeImport}
              </Button>
            )}
            <Button variant="ghost" icon={Trash2} onClick={library.openTrash}>
              {words.trash}
            </Button>
            <Button
              icon={Plus}
              onClick={() => {
                library.setAdding(true)
              }}
            >
              {words.add}
            </Button>
          </div>
        </Toolbar>
      }
    >
      <LibraryBody library={library} className={gridClass} />
      <LibraryAdd library={library} />
    </DesktopScreen>
  )
}
