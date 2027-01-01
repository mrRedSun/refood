import { ArrowLeft, IconButton, TopBar } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { useEffect } from "react"
import { useLayout } from "../../app/layout.tsx"
import { tabPaths } from "../../app/tabs.ts"
import { DesktopScreen, Toolbar } from "../../components/Toolbar.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { byKind, NoteGroup, noteKinds } from "./NoteGroups.tsx"
import { releaseNotes, type NoteKind, type ReleaseNote } from "./notes.ts"
import { useWhatsNew } from "./WhatsNewContext.tsx"

const days = (notes: readonly ReleaseNote[]) =>
  [...new Set(notes.map((note) => note.date))].map((date) => ({
    date,
    notes: notes.filter((note) => note.date === date)
  }))

// The column of each kind stays the same from one day to the next.
const column: Readonly<Record<NoteKind, string>> = {
  new: "col-start-1",
  better: "col-start-2",
  fixed: "col-start-3"
}

/** Everything that changed, by day, newest first. */
export const WhatsNewScreen = () => {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const desktop = useLayout() === "desktop"
  const { seen } = useWhatsNew()
  const newest = releaseNotes[0]?.id
  useEffect(() => {
    if (newest !== undefined) seen(newest)
  }, [newest, seen])

  // The list holds days, not moments, so they are formatted where no time zone moves them.
  const dayName = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
  const title = (date: string) => dayName.format(new Date(`${date}T00:00:00Z`))
  const back = (
    <IconButton
      icon={ArrowLeft}
      label={t.whatsNew.back}
      onClick={() => {
        void navigate({ to: tabPaths.profile })
      }}
    />
  )

  if (desktop) {
    return (
      <DesktopScreen body="flow" toolbar={<Toolbar title={t.whatsNew.title} leading={back} />}>
        <div className="flex max-w-[90rem] flex-col gap-10 px-5 py-8">
          {days(releaseNotes).map((day) => (
            <section key={day.date} className="grid items-start gap-x-8 gap-y-4 xl:grid-cols-[13rem_minmax(0,1fr)]">
              <h2 className="text-title text-text xl:sticky xl:top-20">{title(day.date)}</h2>
              <div className="grid grid-cols-3 items-start gap-8">
                {noteKinds.map((kind) => {
                  const notes = day.notes.filter((note) => note.kind === kind)
                  return notes.length === 0 ? null : (
                    <div key={kind} className={`row-start-1 ${column[kind]}`}>
                      <NoteGroup kind={kind} notes={notes} heading="h3" />
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      </DesktopScreen>
    )
  }

  return (
    <div>
      <TopBar large title={t.whatsNew.title} leading={back} />
      <div className="flex flex-col gap-9 px-4 pt-5 pb-10">
        {days(releaseNotes).map((day) => (
          <section key={day.date} className="flex flex-col gap-4">
            <h2 className="text-title text-text">{title(day.date)}</h2>
            {byKind(day.notes).map((group) => (
              <NoteGroup key={group.kind} heading="h3" {...group} />
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}
