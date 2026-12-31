import { ArrowLeft, Button, ChefHat, History, Image, PenLine, Trash2 } from "@refood/ui"
import { DesktopScreen, Toolbar } from "../../../components/Toolbar.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { DetailPanels, Heading, Ingredients, Macros, Method, Photo, TranslationBar } from "./detailParts.tsx"
import type { Detail } from "./useDetail.ts"
import { useLinking } from "../parts/useLinking.ts"

/**
 * A Recipe in columns that scroll by themselves: its photo, facts and ingredients stay in view while
 * the steps are read beside them. A very wide window gives the ingredients a column of their own.
 */
export const DetailDesktop = ({ detail }: { readonly detail: Detail }) => {
  const { t } = useI18n()
  const words = t.kitchen.recipe
  const linking = useLinking()
  const { recipe, shown } = detail
  return (
    <DesktopScreen
      toolbar={
        <Toolbar
          leading={
            <Button variant="ghost" icon={ArrowLeft} onClick={detail.onBack}>
              {t.recipes.title}
            </Button>
          }
        >
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <Button
              variant="ghost"
              icon={PenLine}
              onClick={() => {
                detail.setEditError(detail.noEditError)
                detail.setPanel("edit")
              }}
            >
              {words.edit}
            </Button>
            <Button
              variant="ghost"
              icon={History}
              onClick={() => {
                detail.setPanel("history")
              }}
            >
              {words.history}
            </Button>
            <Button
              variant="ghost"
              icon={Image}
              onClick={() => {
                detail.setPanel("photo")
              }}
            >
              {words.photo}
            </Button>
            <Button variant="danger" icon={Trash2} disabled={detail.deleting} onClick={detail.remove}>
              {words.delete}
            </Button>
            {shown.steps.length === 0 ? null : (
              <Button
                icon={ChefHat}
                onClick={() => {
                  detail.onCook(detail.chosen, detail.language)
                }}
              >
                {words.cook}
              </Button>
            )}
          </div>
        </Toolbar>
      }
    >
      <article className="flex min-h-0 flex-1">
        <div className="relative flex w-80 shrink-0 flex-col gap-6 overflow-y-auto border-r border-border p-5 xl:w-96 2xl:grid 2xl:w-auto 2xl:grid-cols-[22rem_20rem] 2xl:content-start 2xl:items-start 2xl:gap-x-8">
          <div className="flex flex-col gap-5">
            <Photo detail={detail} />
            <TranslationBar
              view={detail.translation}
              canonical={recipe.content.locale}
              language={detail.language}
              onLanguage={detail.setLanguage}
            />
            <Macros content={shown} />
          </div>
          <Ingredients detail={detail} linking={linking} />
        </div>
        <div className="relative flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto px-8 py-6">
          <Heading detail={detail} className="max-w-[30ch] text-display" />
          <Method detail={detail} linking={linking} />
        </div>
      </article>
      <DetailPanels detail={detail} />
    </DesktopScreen>
  )
}
