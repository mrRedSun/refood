import { ArrowLeft, Button, ChefHat, History, IconButton, PenLine, TopBar, Trash2, useSpring } from "@refood/ui"
import { motion } from "motion/react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { DetailPanels, Heading, Ingredients, Macros, Method, Photo, TranslationBar } from "./detailParts.tsx"
import type { Detail } from "./useDetail.ts"
import { useLinking } from "../parts/useLinking.ts"

export const DetailPhone = ({ detail }: { readonly detail: Detail }) => {
  const { t } = useI18n()
  const words = t.kitchen.recipe
  const linking = useLinking()
  const { reduced, transition } = useSpring("gentle")
  const { recipe, shown } = detail
  return (
    <motion.article
      initial={reduced ? { opacity: 0 } : { opacity: 0, x: 24 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, x: 0 }}
      transition={transition}
      className="pb-8"
    >
      <TopBar
        leading={<IconButton icon={ArrowLeft} label={words.back} onClick={detail.onBack} />}
        trailing={
          <>
            <IconButton
              icon={PenLine}
              label={words.edit}
              onClick={() => {
                detail.setEditError(detail.noEditError)
                detail.setPanel("edit")
              }}
            />
            <IconButton
              icon={History}
              label={words.history}
              onClick={() => {
                detail.setPanel("history")
              }}
            />
            <IconButton icon={Trash2} label={words.delete} disabled={detail.deleting} onClick={detail.remove} />
          </>
        }
      />
      <div className="flex flex-col gap-6 px-4">
        <Photo detail={detail} change />
        <Heading detail={detail} className="text-display" />
        <TranslationBar
          view={detail.translation}
          canonical={recipe.content.locale}
          language={detail.language}
          onLanguage={detail.setLanguage}
        />
        <Macros content={shown} />
        <Ingredients detail={detail} linking={linking} />
        <Method detail={detail} linking={linking} />
        {shown.steps.length === 0 ? null : (
          <div className="sticky bottom-(--nav-bottom) -mx-4 border-t border-border bg-bg px-4 py-2">
            <Button
              size="lg"
              fullWidth
              icon={ChefHat}
              onClick={() => {
                detail.onCook(detail.chosen, detail.language)
              }}
            >
              {words.cook}
            </Button>
          </div>
        )}
      </div>
      <DetailPanels detail={detail} />
    </motion.article>
  )
}
