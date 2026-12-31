import { CalendarDays, TopBar } from "@refood/ui"
import { EmptyState } from "../components/EmptyState.tsx"
import { useI18n } from "../i18n/I18n.tsx"

/** The WeeklyPlan and the Silpo shopping drawer arrive with #23. */
export const PlanTab = () => {
  const { t } = useI18n()
  return (
    <div>
      <TopBar large title={t.plan.title} />
      <EmptyState icon={CalendarDays} title={t.plan.emptyTitle} hint={t.plan.emptyHint} />
    </div>
  )
}
