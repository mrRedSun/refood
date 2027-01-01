import { eats, type Eaters, type MemberId, type PersonWeek, type WeekView } from "@refood/domain"
import { cx } from "@refood/ui"
import { createContext, use, type ReactNode } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { MemberAvatar } from "../../profile/picture/Pictures.tsx"

/**
 * The week as one Member reads it: only the dishes they eat, and their own figures. Without a
 * Member, the whole Household's dishes with the reader's own figures.
 */
export const viewFor = (view: WeekView, person: MemberId | undefined): WeekView => {
  const chosen = person === undefined ? undefined : view.people.find((week) => week.memberId === person)
  if (chosen === undefined) return view
  return {
    ...view,
    slots: view.slots.filter(({ slot }) => eats(slot.eatenBy, chosen.memberId)),
    days: chosen.days,
    week: chosen.week
  }
}

/** The Members a dish is for, in the Household's order; none when it is for everyone. */
export const eatersOf = (eaters: Eaters, people: readonly PersonWeek[]): readonly PersonWeek[] =>
  eaters._tag === "Everyone" ? [] : people.filter((person) => eaters.memberIds.includes(person.memberId))

const PeopleContext = createContext<readonly PersonWeek[]>([])

/** The Household's Members, for the dishes of one week to name. */
export const PeopleProvider = ({
  people,
  children
}: {
  readonly people: readonly PersonWeek[]
  readonly children: ReactNode
}) => <PeopleContext value={people}>{children}</PeopleContext>

export const usePeople = (): readonly PersonWeek[] => use(PeopleContext)

/** Small pictures of who a dish is for, only when it is not for everyone. */
export const EatersBadge = ({ eaters, className }: { readonly eaters: Eaters; readonly className?: string }) => {
  const { t } = useI18n()
  const shown = eatersOf(eaters, usePeople())
  if (shown.length === 0) return null
  return (
    <span
      role="img"
      aria-label={t.plan.forPeople(shown.map((person) => person.displayName).join(", "))}
      className={cx("inline-flex -space-x-1.5", className)}
    >
      {shown.map((person) => (
        <span key={person.memberId} aria-hidden="true" className="rounded-full ring-2 ring-surface">
          <MemberAvatar id={person.memberId} name={person.displayName} size="xs" />
        </span>
      ))}
    </span>
  )
}

/** Shows the whole Household's week, or one Member's. Only a Household of two or more has it. */
export const PersonFilter = ({
  value,
  onChange,
  className
}: {
  readonly value: MemberId | undefined
  readonly onChange: (person: MemberId | undefined) => void
  readonly className?: string
}) => {
  const { t } = useI18n()
  const people = usePeople()
  if (people.length < 2) return null
  const chip = (selected: boolean) =>
    cx(
      "inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-control border px-3 text-footnote font-medium transition-colors",
      selected
        ? "border-primary bg-primary text-on-primary"
        : "border-border bg-surface text-text hover:bg-surface-muted"
    )
  return (
    <div role="group" aria-label={t.plan.whoseWeek} className={cx("flex flex-wrap gap-2", className)}>
      <button
        type="button"
        aria-pressed={value === undefined}
        className={chip(value === undefined)}
        onClick={() => {
          onChange(undefined)
        }}
      >
        {t.plan.wholeHousehold}
      </button>
      {people.map((person) => (
        <button
          key={person.memberId}
          type="button"
          aria-pressed={value === person.memberId}
          className={cx(chip(value === person.memberId), "pl-1")}
          onClick={() => {
            onChange(person.memberId)
          }}
        >
          <span aria-hidden="true">
            <MemberAvatar id={person.memberId} name={person.displayName} size="xs" />
          </span>
          <span className="break-words">{person.displayName}</span>
        </button>
      ))}
    </div>
  )
}
