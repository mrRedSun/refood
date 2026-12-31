import { ChefHat, TopBar } from "@refood/ui"
import { EmptyState } from "../components/EmptyState.tsx"
import { useI18n } from "../i18n/I18n.tsx"

/** Chat with the agent arrives with #23; until then, the tab says what it will hold. */
export const ChatTab = () => {
  const { t } = useI18n()
  return (
    <div>
      <TopBar large title={t.chat.title} />
      <EmptyState icon={ChefHat} title={t.chat.emptyTitle} hint={t.chat.emptyHint} />
    </div>
  )
}
