import { nextVersion, scaleRecipe, Servings, type Locale } from "@refood/domain"
import { Option } from "effect"
import { useMemo, useState } from "react"
import { useCall } from "../../../api/useCall.ts"
import { useNotices } from "../../../app/Notices.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { recipeCalls, type RecipeRecord } from "../api/RecipeApi.ts"
import { useTranslation } from "../useTranslation.ts"
import { failureText } from "./shared.tsx"

export type Panel = "none" | "more" | "edit" | "history" | "photo"

export interface DetailProps {
  readonly recipe: RecipeRecord
  readonly onRecipe: (recipe: RecipeRecord) => void
  readonly onReload: () => void
  readonly onBack: () => void
  /** The servings the page opens at; the Recipe's own where there are none. */
  readonly servings: Option.Option<Servings>
  /** The page's way back and its name. */
  readonly back: { readonly label: string; readonly run: () => void }
  /** Called when Undo has brought a deleted Recipe back. */
  readonly onRestored: () => void
  readonly onCook: (servings: Servings, language: Locale) => void
}

/** A Recipe on screen: its language, servings, open panel and the writes made from it. */
export const useDetail = (props: DetailProps) => {
  const { recipe, onRestored, onBack } = props
  const { t, locale } = useI18n()
  const words = t.kitchen.recipe
  const call = useCall()
  const { notify } = useNotices()
  const [servings, setServings] = useState(props.servings)
  const [language, setLanguage] = useState<Locale>(locale)
  // The Member switching the app's language switches the recipe's too.
  const [appLocale, setAppLocale] = useState(locale)
  if (appLocale !== locale) {
    setAppLocale(locale)
    setLanguage(locale)
  }
  const [panel, setPanel] = useState<Panel>("none")
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [editError, setEditError] = useState<Option.Option<{ text: string; conflict: boolean }>>(Option.none())
  const translation = useTranslation(recipe, language)
  const text = translation._tag === "Translated" ? translation.content : recipe.content
  const chosen = Option.getOrElse(servings, () => recipe.content.servings)
  const shown = useMemo(() => scaleRecipe(text, chosen), [text, chosen])
  const counted = useMemo(() => scaleRecipe(recipe.content, chosen), [recipe.content, chosen])

  const remove = () => {
    if (deleting) return
    setDeleting(true)
    void call(recipeCalls.remove(recipe.id, recipe.version)).then((outcome) => {
      if (outcome._tag === "Ok") {
        notify(words.deleted, {
          label: words.undo,
          run: () => {
            // The toast outlives this screen, so the undo runs outside it.
            void call(recipeCalls.undelete(recipe.id, nextVersion(recipe.version))).then((undone) => {
              if (undone._tag === "Ok") onRestored()
              else if (undone._tag === "Err") notify(failureText(t, undone.error))
            })
          }
        })
        onBack()
      } else {
        setDeleting(false)
        if (outcome._tag === "Err") notify(failureText(t, outcome.error))
      }
    })
  }

  return {
    ...props,
    language,
    setLanguage,
    panel,
    setPanel,
    saving,
    setSaving,
    deleting,
    editError,
    setEditError,
    noEditError: Option.none<{ text: string; conflict: boolean }>(),
    translation,
    chosen,
    setServings: (value: number) => {
      setServings(Option.some(Servings.make(value)))
    },
    shown,
    counted,
    remove,
    /** The language of the text on screen. */
    textLang: translation._tag === "Translated" ? language : recipe.content.locale
  }
}

export type Detail = ReturnType<typeof useDetail>
