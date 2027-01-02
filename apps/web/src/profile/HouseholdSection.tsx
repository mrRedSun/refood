import type { HouseholdView, MemberId, MemberProfile } from "@refood/domain"
import {
  Button,
  IconButton,
  ListGroup,
  ListRow,
  LogOut,
  Plus,
  RotateCcw,
  Sheet,
  Skeleton,
  TextField,
  UserMinus,
  Users
} from "@refood/ui"
import { Option } from "effect"
import { useReducer, useState } from "react"
import { outcomeOf } from "../api/remote.ts"
import { useRun } from "../api/Run.tsx"
import { calls } from "../api/WebApi.ts"
import { useNotices } from "../app/Notices.tsx"
import { useI18n } from "../i18n/I18n.tsx"
import { useSession } from "../session/Session.tsx"
import { useForgetDevice } from "./forgetDevice.ts"
import { InviteSheetView } from "./InviteSheet.tsx"
import { MemberAvatar } from "./picture/Pictures.tsx"
import {
  closedInviteSheet,
  inviteReducer,
  orderMembers,
  parseHouseholdName,
  type HouseholdSection as Section
} from "./household.ts"

/** Whom the question is about: another Member to remove, or the caller, who would leave. */
type Removing = { readonly _tag: "Remove"; readonly member: MemberProfile } | { readonly _tag: "Leave" }

/**
 * Asks before a Member is removed or leaves, saying what happens, and does it. Leaving signs the
 * Member out on this device too, since every session of theirs has ended.
 */
const RemoveSheet = ({
  removing,
  view,
  me,
  onClose,
  onChanged
}: {
  /** None while the sheet is closed. */
  readonly removing: Removing | undefined
  readonly view: HouseholdView
  readonly me: MemberId
  readonly onClose: () => void
  /** Reads the Household again. */
  readonly onChanged: () => void
}) => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const { markSignedOut } = useSession()
  const forgetDevice = useForgetDevice()
  const [pending, setPending] = useState(false)
  const household = view.household.name
  const alone = view.members.every((member) => member.id === me)

  const confirm = (asked: Removing) => {
    const memberId = asked._tag === "Leave" ? me : asked.member.id
    setPending(true)
    void run(calls.removeMember(memberId)).then((exit) => {
      setPending(false)
      const outcome = outcomeOf(exit)
      switch (outcome._tag) {
        case "Ok":
          onClose()
          if (asked._tag === "Leave") {
            forgetDevice()
            return
          }
          notify(t.profile.memberRemoved(asked.member.displayName))
          onChanged()
          return
        case "Err":
          switch (outcome.error._tag) {
            case "MemberNotFound":
              onClose()
              onChanged()
              if (asked._tag === "Remove") notify(t.profile.memberGone(asked.member.displayName))
              return
            case "SignInRequired":
              markSignedOut()
              return
            case "HouseholdRequired":
            case "ApiUnavailable":
            case "UnexpectedFailure":
              notify(asked._tag === "Leave" ? t.profile.leaveFailed : t.profile.removeMemberFailed)
              return
          }
          return
        case "Interrupted":
          return
      }
    })
  }

  const title =
    removing?._tag === "Remove"
      ? t.profile.removeMemberTitle(removing.member.displayName, household)
      : t.profile.leaveTitle(household)
  return (
    <Sheet open={removing !== undefined} onClose={onClose} title={title} closeLabel={t.close}>
      <div className="flex flex-col gap-4">
        {removing?._tag === "Remove" ? (
          <p className="text-callout text-text-muted">{t.profile.removeMemberHint(removing.member.displayName)}</p>
        ) : (
          <>
            <p className="text-callout text-text-muted">{t.profile.leaveHint}</p>
            {alone ? <p className="text-callout text-text-muted">{t.profile.leaveLastHint}</p> : null}
          </>
        )}
        <Button
          variant="danger"
          icon={removing?._tag === "Remove" ? UserMinus : LogOut}
          fullWidth
          disabled={pending}
          onClick={() => {
            if (removing !== undefined) confirm(removing)
          }}
        >
          {removing?._tag === "Remove"
            ? t.profile.removeMemberConfirm(removing.member.displayName)
            : t.profile.leaveConfirm(household)}
        </Button>
      </div>
    </Sheet>
  )
}

const Members = ({
  view,
  me,
  onChanged
}: {
  readonly view: HouseholdView
  readonly me: MemberId
  readonly onChanged: () => void
}) => {
  const { t, locale } = useI18n()
  const run = useRun()
  const { markSignedOut } = useSession()
  const [sheet, dispatch] = useReducer(inviteReducer, closedInviteSheet)
  const [removing, setRemoving] = useState<Removing | undefined>(undefined)

  const requestInvite = () => {
    dispatch({ _tag: "Requested" })
    void run(calls.createInvite).then((exit) => {
      const outcome = outcomeOf(exit)
      switch (outcome._tag) {
        case "Ok":
          dispatch({ _tag: "Created", created: outcome.value })
          return
        case "Err":
          // Trying again cannot work without a session.
          if (outcome.error._tag === "SignInRequired") markSignedOut()
          else dispatch({ _tag: "Failed" })
          return
        case "Interrupted":
          return
      }
    })
  }

  return (
    <>
      <ListGroup heading={t.profile.household}>
        {orderMembers(view.members, me, locale).map((member) => (
          <ListRow
            key={member.id}
            leading={<MemberAvatar id={member.id} name={member.displayName} size="md" />}
            title={member.displayName}
            {...(member.id === me
              ? { description: t.profile.you }
              : {
                  trailing: (
                    <IconButton
                      icon={UserMinus}
                      label={t.profile.removeMemberNamed(member.displayName)}
                      onClick={() => {
                        setRemoving({ _tag: "Remove", member })
                      }}
                    />
                  )
                })}
          />
        ))}
        <ListRow icon={Plus} title={t.profile.invite} onPress={requestInvite} />
        <ListRow
          icon={LogOut}
          title={t.profile.leave}
          onPress={() => {
            setRemoving({ _tag: "Leave" })
          }}
        />
      </ListGroup>
      <RemoveSheet
        removing={removing}
        view={view}
        me={me}
        onChanged={onChanged}
        onClose={() => {
          setRemoving(undefined)
        }}
      />
      <InviteSheetView
        sheet={sheet}
        householdName={view.household.name}
        onRetry={requestInvite}
        onClose={() => {
          dispatch({ _tag: "Closed" })
        }}
      />
    </>
  )
}

const CreateHousehold = ({
  onCreated,
  onOutOfDate
}: {
  readonly onCreated: (view: HouseholdView) => void
  /** The api says the Member has a Household after all, so it has to be loaded again. */
  readonly onOutOfDate: () => void
}) => {
  const { t } = useI18n()
  const run = useRun()
  const { markSignedOut } = useSession()
  const { notify } = useNotices()
  const [name, setName] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const parsed = parseHouseholdName(name)

  const submit = (event: { readonly preventDefault: () => void }) => {
    event.preventDefault()
    if (Option.isNone(parsed) || pending) return
    setPending(true)
    setError(undefined)
    void run(calls.createHousehold(parsed.value)).then((exit) => {
      setPending(false)
      const outcome = outcomeOf(exit)
      switch (outcome._tag) {
        case "Ok":
          onCreated(outcome.value)
          return
        case "Err":
          switch (outcome.error._tag) {
            case "AlreadyInHousehold":
              // Another device or a lost answer created it. A toast outlives this form.
              notify(t.profile.alreadyInHousehold)
              onOutOfDate()
              return
            case "SignInRequired":
              markSignedOut()
              return
            case "ApiUnavailable":
            case "UnexpectedFailure":
              setError(t.profile.createFailed)
              return
          }
          return
        case "Interrupted":
          return
      }
    })
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 className="px-4 text-footnote font-medium text-text-muted">{t.profile.household}</h2>
      <form
        onSubmit={submit}
        className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 shadow-card"
      >
        <div className="flex flex-col gap-1">
          <p className="text-headline text-text">{t.profile.householdEmptyTitle}</p>
          <p className="text-callout text-text-muted">{t.profile.householdEmptyHint}</p>
        </div>
        <TextField
          label={t.profile.householdName}
          value={name}
          onValueChange={setName}
          maxLength={80}
          autoComplete="off"
          {...(error === undefined ? {} : { error })}
        />
        <Button type="submit" icon={Users} disabled={Option.isNone(parsed) || pending}>
          {t.profile.createHousehold}
        </Button>
      </form>
    </section>
  )
}

export interface HouseholdSectionProps {
  readonly section: Section
  readonly me: MemberId
  readonly onRetry: () => void
  readonly onCreated: (view: HouseholdView) => void
}

/** The Household and its Members with a way to invite, or a way to create one, in each of its states. */
export const HouseholdSection = ({ section, me, onRetry, onCreated }: HouseholdSectionProps) => {
  const { t } = useI18n()
  switch (section._tag) {
    case "Loading":
      return (
        <ListGroup heading={t.profile.household}>
          <div role="status" className="flex flex-col">
            <span className="sr-only">{t.loading}</span>
            {[0, 1].map((index) => (
              <div key={index} aria-hidden="true" className="flex min-h-14 items-center gap-3 px-4 py-2">
                <Skeleton className="size-10 rounded-full" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            ))}
          </div>
        </ListGroup>
      )
    case "Failed":
      return (
        <ListGroup heading={t.profile.household}>
          <div className="flex flex-col items-start gap-3 px-4 py-4">
            <p className="text-callout text-text-muted">{t.profile.householdFailed}</p>
            {section.signInRequired ? (
              <form method="get" action="/auth/sign-in">
                <input type="hidden" name="returnTo" value="/profile" />
                <Button type="submit" variant="secondary">
                  {t.signIn.button}
                </Button>
              </form>
            ) : (
              <Button variant="secondary" icon={RotateCcw} onClick={onRetry}>
                {t.tryAgain}
              </Button>
            )}
          </div>
        </ListGroup>
      )
    case "None":
      return <CreateHousehold onCreated={onCreated} onOutOfDate={onRetry} />
    case "Ready":
      return <Members view={section.view} me={me} onChanged={onRetry} />
  }
}
