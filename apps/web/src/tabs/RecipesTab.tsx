import { BookOpen, TopBar } from "@refood/ui"
import { EmptyState } from "../components/EmptyState.tsx"
import { useI18n } from "../i18n/I18n.tsx"

/** The library arrives with #22, once the Recipe endpoints exist. */
export const RecipesTab = () => {
  const { t } = useI18n()
  return (
    <div>
      <TopBar large title={t.recipes.title} />
      <EmptyState icon={BookOpen} title={t.recipes.emptyTitle} hint={t.recipes.emptyHint} />
    </div>
  )
}
