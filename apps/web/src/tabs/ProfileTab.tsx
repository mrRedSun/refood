import {
  Button,
  Download,
  ListGroup,
  ListRow,
  LogOut,
  NotebookPen,
  Skeleton,
  Sparkles,
  Toggle,
  TopBar
} from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { useState } from "react"
import { outcomeOf } from "../api/remote.ts"
import { useRun } from "../api/Run.tsx"
import { useRemote } from "../api/useRemote.ts"
import { calls } from "../api/WebApi.ts"
import { useLayout } from "../app/layout.tsx"
import { useNotices } from "../app/Notices.tsx"
import { kitchenNotesPath, whatsNewPath } from "../app/tabs.ts"
import { LegalLinks } from "../components/LegalLinks.tsx"
import { useChatSession } from "../features/chat/ChatSession.tsx"
import { ConnectionsSection } from "../features/connections/ConnectionsSection.tsx"
import { sessionStore } from "../features/cooking/sessionStore.ts"
import { forgetParkedTicks } from "../features/plan/offlineTicks.ts"
import { forgetOfflineReads } from "../offline/register.ts"
import { DesktopScreen, Toolbar } from "../components/Toolbar.tsx"
import { useInstall } from "../features/install/InstallContext.tsx"
import { SilpoSection } from "../features/silpo/SilpoSection.tsx"
import { useWhatsNew } from "../features/whatsNew/WhatsNewContext.tsx"
import { useI18n } from "../i18n/I18n.tsx"
import { Appearance } from "../profile/Appearance.tsx"
import { ChefSection } from "../profile/ChefSection.tsx"
import { householdSection, type HouseholdSection as Section } from "../profile/household.ts"
import { HouseholdSection } from "../profile/HouseholdSection.tsx"
import { ProfilePicture } from "../profile/picture/ProfilePicture.tsx"
import { useMember, useSession } from "../session/Session.tsx"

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

/** The way to the list of changes, and whether to be told of new ones. */
const WhatsNewRows = () => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const { tell, setTell } = useWhatsNew()
  return (
    <ListGroup>
      <ListRow
        icon={Sparkles}
        title={t.whatsNew.title}
        onPress={() => {
          void navigate({ to: whatsNewPath })
        }}
      />
      {tell === undefined ? null : (
        <ListRow
          title={t.whatsNew.tell}
          trailing={<Toggle checked={tell} onChange={setTell} label={t.whatsNew.tell} />}
        />
      )}
    </ListGroup>
  )
}

/** The way to the Household's KitchenNotes, which have a page of their own, however many there are. */
const KitchenNotesRow = () => {
  const { t } = useI18n()
  const navigate = useNavigate()
  return (
    <ListGroup>
      <ListRow
        icon={NotebookPen}
        title={t.profile.kitchenNotes}
        description={t.profile.kitchenNotesRow}
        onPress={() => {
          void navigate({ to: kitchenNotesPath })
        }}
      />
    </ListGroup>
  )
}

/** Profile: who is signed in, appearance, the Household, the way to its KitchenNotes and what is connected. */
export const ProfileTab = () => {
  const { t } = useI18n()
  const member = useMember()
  const desktop = useLayout() === "desktop"
  const { markSignedOut } = useSession()
  const { notify } = useNotices()
  const run = useRun()
  const { drafts } = useChatSession()
  const household = useRemote(calls.currentHousehold)
  const { offer, install } = useInstall()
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
          // Nothing of this Member stays on the device: drafts, cooking, ticks and what was kept offline.
          drafts.forget()
          sessionStore.forgetAll()
          forgetParkedTicks()
          void forgetOfflineReads(window.caches).then(markSignedOut)
          return
        case "Err":
          notify(t.profile.signOutFailed)
          return
        case "Interrupted":
          return
      }
    })
  }

  const identity = (
    <div className="flex items-center gap-4 rounded-xl border border-border bg-surface p-4 shadow-card">
      <ProfilePicture member={member} />
      <div className="flex min-w-0 flex-col">
        <p className="truncate text-headline text-text">{member.displayName}</p>
        <HouseholdLine section={section} />
      </div>
    </div>
  )
  const sections = [
    <Appearance key="appearance" />,
    <WhatsNewRows key="whats-new" />,
    ...(offer._tag === "Available"
      ? [
          <ListGroup key="install">
            <ListRow icon={Download} title={t.install.title} description={t.install.row} onPress={install} />
          </ListGroup>
        ]
      : []),
    <HouseholdSection
      key="household"
      section={section}
      me={member.id}
      onRetry={household.reload}
      onCreated={(view) => {
        household.replace(Option.some(view))
      }}
    />,
    // Notes belong to a Household, so there are none to ask for before there is one. The chef's model
    // is asked for only then too, and draws nothing unless this Household runs the server.
    ...(section._tag === "Ready" ? [<KitchenNotesRow key="notes" />, <ChefSection key="chef" />] : []),
    <SilpoSection key="silpo" me={member.id} />,
    <ConnectionsSection key="connections" />
  ]
  const signOut = (
    <Button variant="danger" icon={LogOut} fullWidth={!desktop} disabled={signingOut} onClick={onSignOut}>
      {t.profile.signOut}
    </Button>
  )

  if (desktop) {
    return (
      <DesktopScreen
        body="flow"
        toolbar={
          <Toolbar title={t.profile.title}>
            <div className="ml-auto">{signOut}</div>
          </Toolbar>
        }
      >
        <div className="flex-1 p-6">
          {/* Sections flow into as many columns as the window has room for. */}
          <div className="columns-2 gap-6 2xl:columns-3 min-[137.5rem]:columns-4">
            {[<div key="identity">{identity}</div>, ...sections].map((part) => (
              <div key={part.key} className="mb-6 break-inside-avoid empty:hidden">
                {part}
              </div>
            ))}
          </div>
          <LegalLinks className="justify-start" />
        </div>
      </DesktopScreen>
    )
  }

  return (
    <div>
      <TopBar large title={t.profile.title} />
      <div className="flex flex-col gap-7 px-4 pb-10">
        {identity}
        {sections}
        {signOut}
        <LegalLinks />
      </div>
    </div>
  )
}
