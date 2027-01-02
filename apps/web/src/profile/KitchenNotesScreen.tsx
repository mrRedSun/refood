import { ArrowLeft, Button, IconButton, RotateCcw, Skeleton, TopBar } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { useRemote } from "../api/useRemote.ts"
import { calls } from "../api/WebApi.ts"
import { useLayout } from "../app/layout.tsx"
import { tabPaths } from "../app/tabs.ts"
import { DesktopScreen, Toolbar } from "../components/Toolbar.tsx"
import { useI18n } from "../i18n/I18n.tsx"
import { useMember } from "../session/Session.tsx"
import { householdSection } from "./household.ts"
import { KitchenNotesSection } from "./KitchenNotesSection.tsx"

/** The Household's KitchenNotes on a page of their own, reached from Profile. */
export const KitchenNotesScreen = () => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const member = useMember()
  const desktop = useLayout() === "desktop"
  const household = useRemote(calls.currentHousehold)
  const section = householdSection(household.state)

  if (member === undefined) return null

  const back = (
    <IconButton
      icon={ArrowLeft}
      label={t.whatsNew.back}
      onClick={() => {
        void navigate({ to: tabPaths.profile })
      }}
    />
  )
  const body = (() => {
    switch (section._tag) {
      case "Loading":
        return (
          <div role="status">
            <span className="sr-only">{t.loading}</span>
            <Skeleton className="h-14 w-full" />
          </div>
        )
      case "Failed":
        return (
          <div className="flex flex-col items-start gap-3">
            <p className="text-callout text-text-muted">{t.profile.kitchenNotesFailed}</p>
            <Button variant="secondary" icon={RotateCcw} onClick={household.reload}>
              {t.tryAgain}
            </Button>
          </div>
        )
      // Notes belong to a Household, so there are none before there is one.
      case "None":
        return <p className="text-callout text-text-muted">{t.profile.kitchenNotesNeedHousehold}</p>
      case "Ready":
        return <KitchenNotesSection members={section.view.members} me={member.id} heading={false} />
    }
  })()

  if (desktop) {
    return (
      <DesktopScreen body="flow" toolbar={<Toolbar title={t.profile.kitchenNotes} leading={back} />}>
        <div className="flex max-w-[48rem] flex-col gap-4 px-5 py-8">{body}</div>
      </DesktopScreen>
    )
  }

  return (
    <div>
      <TopBar large title={t.profile.kitchenNotes} leading={back} />
      <div className="flex flex-col gap-4 px-4 pt-5 pb-10">{body}</div>
    </div>
  )
}
