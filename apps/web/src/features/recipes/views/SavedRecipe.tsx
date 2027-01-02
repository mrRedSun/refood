import { CalendarDays, Ellipsis, PenLine } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import { useLayout } from "../../../app/layout.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useUnderway } from "../../cooking/Kitchen.tsx"
import { AddToPlanSheet, type Planned } from "../../plan/AddToPlanSheet.tsx"
import { DetailPanels, TranslationStatus } from "./detailParts.tsx"
import { RecipePage, type PageAction } from "./RecipePage.tsx"
import type { Detail } from "./useDetail.ts"

/** A saved Recipe's page, with everything that changes it. */
export const SavedRecipe = ({ detail }: { readonly detail: Detail }) => {
  const { t } = useI18n()
  const words = t.kitchen.recipe
  const desktop = useLayout() === "desktop"
  const [planned, setPlanned] = useState<Option.Option<Planned>>(Option.none())
  const { recipe, shown } = detail
  const edit: PageAction = {
    icon: PenLine,
    label: words.edit,
    run: () => {
      detail.setEditError(detail.noEditError)
      detail.setPanel("edit")
    }
  }
  const more: PageAction = {
    icon: Ellipsis,
    label: t.kitchen.cards.more,
    run: () => {
      detail.setPanel("more")
    }
  }
  const underway = useUnderway(recipe.id)
  const cook = () => {
    detail.onCook(detail.chosen, detail.language)
  }
  return (
    <>
      <RecipePage
        content={{ ...shown, locale: detail.textLang }}
        written={recipe.content}
        onServings={detail.setServings}
        photo={recipe.photo}
        timerKey={`recipe:${recipe.id}`}
        back={detail.back}
        actions={desktop ? [edit, more] : [more]}
        plan={{
          icon: CalendarDays,
          label: t.kitchen.cards.addToPlan,
          run: () => {
            setPlanned(Option.some({ recipeId: recipe.id, title: shown.title, servings: detail.chosen }))
          }
        }}
        cook={shown.steps.length === 0 ? Option.none() : Option.some(cook)}
        {...Option.match(underway, {
          onNone: () => ({}),
          onSome: ({ startOver }) => ({
            startOver: () => {
              startOver()
              cook()
            }
          })
        })}
        status={
          <TranslationStatus
            view={detail.translation}
            onOriginal={() => {
              detail.setLanguage(recipe.content.locale)
            }}
          />
        }
      />
      <DetailPanels detail={detail} />
      <AddToPlanSheet
        planned={planned}
        onClose={() => {
          setPlanned(Option.none())
        }}
      />
    </>
  )
}
