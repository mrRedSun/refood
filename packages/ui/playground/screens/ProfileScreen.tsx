import { useState } from "react"
import {
  Avatar,
  Button,
  Flame,
  ListGroup,
  ListRow,
  LogOut,
  NotebookPen,
  Plug,
  Plus,
  ShoppingBasket,
  Toggle,
  TopBar,
  type ThemeName
} from "../../src/index.ts"
import { currentMember as me, household } from "../data.ts"
import type { Locale } from "../i18n.ts"
import { AppearanceControls, type ScreenProps } from "../shared.tsx"

export interface ProfileScreenProps extends ScreenProps {
  readonly theme: ThemeName
  readonly onTheme: (theme: ThemeName) => void
  readonly onLocale: (locale: Locale) => void
}

export const ProfileScreen = ({ t, locale, theme, onTheme, onLocale }: ProfileScreenProps) => {
  const [timerNotifications, setTimerNotifications] = useState(true)
  return (
    <div>
      <TopBar large title={t.profile.title} />
      <div className="flex flex-col gap-7 px-4 pb-10">
        <div className="flex items-center gap-4 px-1">
          <Avatar name={me.name[locale]} size="lg" />
          <div className="flex min-w-0 flex-col">
            <p className="truncate text-headline text-text">{me.name[locale]}</p>
            <p className="text-callout text-text-muted">
              {t.profile.householdLine(household.name[locale], household.members.length)}
            </p>
          </div>
        </div>

        <AppearanceControls t={t} theme={theme} locale={locale} onTheme={onTheme} onLocale={onLocale} />

        <ListGroup heading={t.profile.targets}>
          <ListRow
            icon={Flame}
            title={t.profile.dailyTarget}
            description={t.profile.dailyTargetLine(2100, 110)}
            onPress={() => undefined}
          />
        </ListGroup>

        <ListGroup heading={t.profile.household}>
          {household.members.map((member) => (
            <ListRow
              key={member.name.en}
              leading={<Avatar name={member.name[locale]} size="md" />}
              title={member.name[locale]}
              description={member.role[locale]}
            />
          ))}
          <ListRow icon={Plus} title={t.profile.invite} onPress={() => undefined} />
        </ListGroup>

        <ListGroup heading={t.profile.kitchenNotes}>
          {household.kitchenNotes.map((note) => (
            <ListRow key={note.en} icon={NotebookPen} title={note[locale]} />
          ))}
        </ListGroup>
        <p className="-mt-5 px-4 text-footnote text-text-muted">{t.profile.kitchenNotesHint}</p>

        <ListGroup heading={t.profile.connections}>
          <ListRow
            icon={ShoppingBasket}
            title={t.profile.silpo}
            description={t.profile.silpoConnected}
            onPress={() => undefined}
          />
          <ListRow
            icon={Plug}
            title={t.profile.mcpClients}
            description={t.profile.mcpClientsLine(2)}
            onPress={() => undefined}
          />
          <ListRow
            title={t.profile.timerNotifications}
            trailing={
              <Toggle
                label={t.profile.timerNotifications}
                checked={timerNotifications}
                onChange={setTimerNotifications}
              />
            }
          />
        </ListGroup>

        <Button variant="danger" icon={LogOut} fullWidth>
          {t.profile.signOut}
        </Button>
      </div>
    </div>
  )
}
