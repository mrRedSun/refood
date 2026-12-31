import {
  Button,
  Languages,
  Sheet,
  ChevronRight,
  History,
  Icon,
  Image,
  PenLine,
  Trash2,
  type IconGlyph
} from "@refood/ui"
import { Option } from "effect"
import { useCall } from "../../../api/useCall.ts"
import { useNotices } from "../../../app/Notices.tsx"
import { languageNames, languageOrder, useI18n } from "../../../i18n/I18n.tsx"
import { recipeCalls } from "../api/RecipeApi.ts"
import { draftOf } from "../model/draft.ts"
import type { TranslationView } from "../useTranslation.ts"
import { HistorySheet } from "./HistorySheet.tsx"
import { PhotoSheet } from "./PhotoSheet.tsx"
import { RecipeEditor } from "./RecipeEditor.tsx"
import { StatusLine } from "./RecipePage.tsx"
import { failureText, Problem } from "./shared.tsx"
import type { Detail } from "./useDetail.ts"

/** What is being done about the language of the text on screen, when it is not the Recipe's own. */
export const TranslationStatus = ({
  view,
  onOriginal
}: {
  readonly view: TranslationView
  readonly onOriginal: () => void
}) => {
  const { t } = useI18n()
  const words = t.kitchen.recipe
  const status = (): string => {
    switch (view._tag) {
      case "Original":
        return ""
      case "Translating":
        return words.translating
      case "Translated":
        return words.translated
      case "Failed":
        return words.translationFailed
      case "Limited":
        return words.translationLimited(Math.max(1, Math.ceil(view.retryAfterSeconds / 60)))
    }
  }
  return (
    <div role="status" aria-live="polite">
      {view._tag === "Original" ? null : (
        <StatusLine icon={Languages}>
          <span>{status()}</span>
          <Button variant="ghost" className="-my-2" onClick={onOriginal}>
            {words.showOriginal}
          </Button>
        </StatusLine>
      )}
    </div>
  )
}

const MenuRow = ({
  icon,
  label,
  danger = false,
  disabled = false,
  onClick
}: {
  readonly icon: IconGlyph
  readonly label: string
  readonly danger?: boolean
  readonly disabled?: boolean
  readonly onClick: () => void
}) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className={`flex min-h-13 w-full cursor-pointer items-center gap-3 text-left text-body disabled:opacity-40 ${danger ? "text-danger" : "text-text"}`}
  >
    <Icon icon={icon} size={20} />
    <span className="flex-1">{label}</span>
    <Icon icon={ChevronRight} size={18} className="text-text-muted" />
  </button>
)

/** Everything else that can be done with a saved Recipe. */
const MoreSheet = ({ detail }: { readonly detail: Detail }) => {
  const { t } = useI18n()
  const words = t.kitchen.recipe
  return (
    <Sheet
      open={detail.panel === "more"}
      onClose={() => {
        detail.setPanel("none")
      }}
      title={t.kitchen.cards.more}
      closeLabel={t.close}
    >
      <div className="flex flex-col pb-3">
        <MenuRow
          icon={PenLine}
          label={words.edit}
          onClick={() => {
            detail.setEditError(detail.noEditError)
            detail.setPanel("edit")
          }}
        />
        <MenuRow
          icon={Image}
          label={words.photo}
          onClick={() => {
            detail.setPanel("photo")
          }}
        />
        <MenuRow
          icon={History}
          label={words.history}
          onClick={() => {
            detail.setPanel("history")
          }}
        />
        {languageOrder
          .filter((language) => language !== detail.language)
          .map((language) => (
            <MenuRow
              key={language}
              icon={Languages}
              label={`${words.language}: ${languageNames[language]}`}
              onClick={() => {
                detail.setLanguage(language)
                detail.setPanel("none")
              }}
            />
          ))}
        <MenuRow icon={Trash2} label={words.delete} danger disabled={detail.deleting} onClick={detail.remove} />
      </div>
    </Sheet>
  )
}

/** Editing, history and photos, opened from either layout. */
export const DetailPanels = ({ detail }: { readonly detail: Detail }) => {
  const { t } = useI18n()
  const call = useCall()
  const { notify } = useNotices()
  const { recipe, panel, setPanel, saving, setSaving, editError, setEditError, onRecipe, onReload } = detail
  return (
    <>
      <MoreSheet detail={detail} />
      <Sheet
        open={panel === "edit"}
        onClose={() => {
          setPanel("none")
        }}
        title={t.kitchen.editor.editTitle}
        wide
        closeLabel={t.close}
      >
        {Option.match(editError, {
          onNone: () => null,
          onSome: ({ text: message, conflict }) => (
            <div className="flex flex-col gap-2 pb-3">
              <Problem text={message} />
              {conflict ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setPanel("none")
                    onReload()
                  }}
                >
                  {t.kitchen.editor.discardAndReload}
                </Button>
              ) : null}
            </div>
          )
        })}
        <RecipeEditor
          initial={draftOf(recipe.content)}
          saving={saving}
          onSave={(content) => {
            setSaving(true)
            void call(recipeCalls.revise(recipe.id, recipe.revisionId, content)).then((outcome) => {
              setSaving(false)
              if (outcome._tag === "Ok") {
                onRecipe(outcome.value)
                setPanel("none")
              } else if (outcome._tag === "Err") {
                setEditError(
                  Option.some({
                    text: failureText(t, outcome.error),
                    conflict: outcome.error._tag === "RevisionConflict"
                  })
                )
              }
            })
          }}
        />
      </Sheet>
      <HistorySheet
        open={panel === "history"}
        recipe={recipe}
        onRecipe={onRecipe}
        onReload={onReload}
        onClose={() => {
          setPanel("none")
        }}
      />
      <PhotoSheet
        open={panel === "photo"}
        recipe={recipe}
        onReload={onReload}
        onClose={() => {
          setPanel("none")
        }}
        onRecipe={(next) => {
          onRecipe(next)
          setPanel("none")
          notify(t.kitchen.photos.saved)
        }}
      />
    </>
  )
}
