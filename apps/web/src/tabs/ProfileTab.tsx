import {
  Avatar,
  Button,
  Flame,
  ListGroup,
  ListRow,
  LogOut,
  NotebookPen,
  Plug,
  Send,
  Skeleton,
  TopBar
} from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import { outcomeOf } from "../api/remote.ts"
import { useRun } from "../api/Run.tsx"
import { useRemote } from "../api/useRemote.ts"
import { calls } from "../api/WebApi.ts"
import { useNotices } from "../app/Notices.tsx"
import { LegalLinks } from "../components/LegalLinks.tsx"
import { SilpoSection } from "../features/silpo/SilpoSection.tsx"
import { useI18n } from "../i18n/I18n.tsx"
import { Appearance } from "../profile/Appearance.tsx"
import { householdSection, type HouseholdSection as Section } from "../profile/household.ts"
import { HouseholdSection } from "../profile/HouseholdSection.tsx"
import { useMember, useSession } from "../session/Session.tsx"

const Status = ({ text }: { readonly text: string }) => (
  <span className="text-right text-callout text-text-muted">{text}</span>
)

const HouseholdLine = ({ section }: { readonly section: Section }) => {
  const { t } = useI18n()
  switch (section._tag) {
    case "Loading":
      return <Skeleton className="mt-1 h-4 w-40" />
    case "Failed":
      return null
    case "None":
      return <p className="text-callout text-text-muted">{t.profile.noHouseholdLine}</p>
    case "Ready":
      return (
        <p className="text-callout text-text-muted">
          {t.profile.householdLine(section.view.household.name, section.view.members.length)}
        </p>
      )
  }
}

/**
 * Profile: who is signed in, appearance, the Household, and the sections later slices fill (targets,
 * KitchenNotes, connections), each with its empty state for now.
 */
export const ProfileTab = () => {
  const { t } = useI18n()
  const member = useMember()
  const { markSignedOut } = useSession()
  const { notify } = useNotices()
  const run = useRun()
  const household = useRemote(calls.currentHousehold)
  const section = householdSection(household.state)
  const [signingOut, setSigningOut] = useState(false)

  if (member === undefined) return null

  const onSignOut = () => {
    setSigningOut(true)
    void run(calls.signOut).then((exit) => {
      setSigningOut(false)
      const outcome = outcomeOf(exit)
      switch (outcome._tag) {
        case "Ok":
          markSignedOut()
          return
        case "Err":
          notify(t.profile.signOutFailed)
          return
        case "Interrupted":
          return
      }
    })
  }

  return (
    <div>
      <TopBar large title={t.profile.title} />
      <div className="flex flex-col gap-7 px-4 pb-10 lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8">
        <div className="flex items-center gap-4 px-1 lg:col-span-2">
          <Avatar name={member.displayName} size="lg" />
          <div className="flex min-w-0 flex-col">
            <p className="truncate text-headline text-text">{member.displayName}</p>
            <HouseholdLine section={section} />
          </div>
        </div>

        <Appearance />

        <HouseholdSection
          section={section}
          me={member.id}
          onRetry={household.reload}
          onCreated={(view) => {
            household.replace(Option.some(view))
          }}
        />

        <ListGroup heading={t.profile.targets}>
          <ListRow icon={Flame} title={t.profile.targetsEmpty} description={t.profile.targetsHint} />
        </ListGroup>

        <ListGroup heading={t.profile.kitchenNotes}>
          <ListRow icon={NotebookPen} title={t.profile.kitchenNotesEmpty} description={t.profile.kitchenNotesHint} />
        </ListGroup>

        <SilpoSection me={member.id} />

        <ListGroup heading={t.profile.connections}>
          <ListRow icon={Send} title={t.profile.telegram} trailing={<Status text={t.profile.telegramNotLinked} />} />
          <ListRow icon={Plug} title={t.profile.mcpClients} trailing={<Status text={t.profile.mcpClientsNone} />} />
        </ListGroup>

        <div className="lg:col-span-2 lg:w-80 lg:justify-self-center">
          <Button variant="danger" icon={LogOut} fullWidth disabled={signingOut} onClick={onSignOut}>
            {t.profile.signOut}
          </Button>
        </div>
        <LegalLinks className="lg:col-span-2" />
      </div>
    </div>
  )
}
