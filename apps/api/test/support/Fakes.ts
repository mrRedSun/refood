import {
  AvatarRepository,
  HouseholdRepository,
  HouseholdScope,
  InviteRepository,
  MemberRepository,
  SessionRepository,
  type SignInAttempt,
  SignInAttemptRepository,
  TelegramLinkRepository
} from "@refood/db"
import {
  AggregateVersion,
  AlreadyInHousehold,
  MemberNotFound,
  type AvatarId,
  checkOneTimeToken,
  HouseholdId,
  type HouseholdInvite,
  InviteId,
  InviteNotFound,
  inviteStatus,
  InviteUnusable,
  type Locale,
  MemberId,
  type MemberProfile,
  type OneTimeTokenState,
  type SignedInMember,
  type TelegramAccount,
  TelegramAlreadyLinked,
  telegramLinkLifetime,
  TelegramLinkNotFound,
  TelegramLinkUnusable,
  type TelegramUserId,
  type WhatsNewSettings
} from "@refood/domain"
import { DateTime, Duration, Effect, Layer, Option, Result } from "effect"
import { randomBytes, randomUUID } from "node:crypto"

interface StoredMember {
  readonly subject: string
  readonly displayName: string
  readonly locale: Locale
  householdId: Option.Option<HouseholdId>
  whatsNew?: WhatsNewSettings
}

interface StoredInvite extends OneTimeTokenState {
  readonly id: InviteId
  readonly householdId: HouseholdId
  readonly invitedBy: MemberId
  readonly createdAt: DateTime.Utc
}

/** The in-memory state behind the fake repositories, open to tests that need to arrange or inspect it. */
export interface FakeState {
  readonly members: Map<MemberId, StoredMember>
  readonly sessions: Map<string, { readonly memberId: MemberId; readonly expiresAt: DateTime.Utc }>
  readonly attempts: Map<string, SignInAttempt>
  readonly households: Map<HouseholdId, { readonly name: string }>
  readonly invites: Map<string, StoredInvite>
  readonly linkTokens: Map<string, OneTimeTokenState & { readonly account: TelegramAccount }>
  readonly links: Map<TelegramUserId, { readonly memberId: MemberId; readonly account: TelegramAccount }>
  readonly avatars: Map<MemberId, AvatarId>
}

const newWhatsNew: WhatsNewSettings = { since: { _tag: "NewMember" }, tell: true }

export const emptyState = (): FakeState => ({
  members: new Map(),
  sessions: new Map(),
  attempts: new Map(),
  households: new Map(),
  invites: new Map(),
  linkTokens: new Map(),
  links: new Map(),
  avatars: new Map()
})

const signedIn = (id: MemberId, member: StoredMember): SignedInMember => ({
  id,
  displayName: member.displayName,
  locale: member.locale,
  householdId: member.householdId
})

/**
 * In-memory repositories with the same rules as the Postgres ones: a Household per Member, the
 * single-use token rule for invites, and Household scope from `HouseholdScope`.
 */
export const fakeRepositories = (state: FakeState) => {
  const members = MemberRepository.of({
    signIn: (identity) =>
      Effect.sync(() => {
        for (const [id, member] of state.members) {
          if (member.subject === identity.subject) {
            return signedIn(id, member)
          }
        }
        const id = MemberId.make(randomUUID())
        const member = { ...identity, householdId: Option.none<HouseholdId>() }
        state.members.set(id, member)
        return signedIn(id, member)
      }),
    find: (id) =>
      Effect.sync(() => Option.map(Option.fromNullishOr(state.members.get(id)), (member) => signedIn(id, member))),
    whatsNew: (id) => Effect.sync(() => state.members.get(id)?.whatsNew ?? newWhatsNew),
    changeWhatsNew: (id, { seen, tell }) =>
      Effect.sync(() => {
        const member = state.members.get(id)
        if (member === undefined) return
        const before = member.whatsNew ?? newWhatsNew
        member.whatsNew = {
          since: seen === undefined ? before.since : { _tag: "Seen", id: seen },
          tell: tell ?? before.tell
        }
      })
  })

  const sessions = SessionRepository.of({
    create: (session) =>
      Effect.sync(() => {
        state.sessions.set(session.tokenHash, { memberId: session.memberId, expiresAt: session.expiresAt })
      }),
    find: (tokenHash) =>
      Effect.map(DateTime.now, (now) =>
        Option.fromNullishOr(state.sessions.get(tokenHash)).pipe(
          Option.filter((session) => DateTime.isLessThan(now, session.expiresAt)),
          Option.flatMap((session) =>
            Option.fromNullishOr(state.members.get(session.memberId)).pipe(
              Option.map((member) => signedIn(session.memberId, member))
            )
          )
        )
      ),
    remove: (tokenHash) =>
      Effect.sync(() => {
        state.sessions.delete(tokenHash)
      })
  })

  const attempts = SignInAttemptRepository.of({
    begin: (browserHash, attempt) =>
      Effect.sync(() => {
        state.attempts.set(browserHash, attempt)
      }),
    take: (browserHash) =>
      Effect.map(DateTime.now, (now) => {
        const attempt = Option.fromNullishOr(state.attempts.get(browserHash))
        state.attempts.delete(browserHash)
        return Option.filter(attempt, (value) => DateTime.isLessThan(now, value.expiresAt))
      })
  })

  const profiles = (householdId: HouseholdId): MemberProfile[] =>
    [...state.members].flatMap(([id, member]) =>
      Option.contains(member.householdId, householdId)
        ? [
            {
              id,
              householdId,
              displayName: member.displayName,
              locale: member.locale,
              theme: "light" as const,
              food: { allergies: [], dislikes: [] },
              dailyKcalTarget: Option.none()
            }
          ]
        : []
    )

  const view = (householdId: HouseholdId) => ({
    household: {
      id: householdId,
      name: state.households.get(householdId)?.name ?? "",
      version: AggregateVersion.make(0)
    },
    members: profiles(householdId)
  })

  const memberOrDie = (id: MemberId) => Effect.orDie(Effect.fromOption(Option.fromNullishOr(state.members.get(id))))

  const households = HouseholdRepository.of({
    create: (memberId, name) =>
      Effect.gen(function* () {
        const member = yield* memberOrDie(memberId)
        if (Option.isSome(member.householdId)) {
          yield* Effect.fail(new AlreadyInHousehold())
        }
        const id = HouseholdId.make(randomUUID())
        state.households.set(id, { name })
        member.householdId = Option.some(id)
        return view(id)
      }),
    current: Effect.map(Effect.service(HouseholdScope), (scope) => view(scope.householdId)),
    // No endpoint renames a Household yet.
    rename: () => Effect.die(new Error("HouseholdRepository.rename is not faked")),
    targets: Effect.succeed([]),
    // As in Postgres: the row goes from the Household, its sign-in is detached and its ways in end.
    removeMember: (memberId) =>
      Effect.gen(function* () {
        const scope = yield* HouseholdScope
        const member = state.members.get(memberId)
        if (member === undefined || !Option.contains(member.householdId, scope.householdId)) {
          yield* Effect.fail(new MemberNotFound())
        }
        state.members.delete(memberId)
        for (const [hash, session] of state.sessions) if (session.memberId === memberId) state.sessions.delete(hash)
        for (const [user, link] of state.links) if (link.memberId === memberId) state.links.delete(user)
      })
  })

  const toInvite = (invite: StoredInvite, now: DateTime.Utc): HouseholdInvite => ({
    id: invite.id,
    householdId: invite.householdId,
    invitedBy: invite.invitedBy,
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
    status: inviteStatus(invite, now)
  })

  const invites = InviteRepository.of({
    create: (input) =>
      Effect.gen(function* () {
        const scope = yield* Effect.service(HouseholdScope)
        const now = yield* DateTime.now
        const invite: StoredInvite = {
          id: InviteId.make(randomUUID()),
          householdId: scope.householdId,
          invitedBy: scope.memberId,
          createdAt: now,
          expiresAt: input.expiresAt,
          usedAt: Option.none(),
          revokedAt: Option.none()
        }
        state.invites.set(input.tokenHash, invite)
        return toInvite(invite, now)
      }),
    list: Effect.gen(function* () {
      const scope = yield* Effect.service(HouseholdScope)
      const now = yield* DateTime.now
      return [...state.invites.values()]
        .filter((invite) => invite.householdId === scope.householdId)
        .map((invite) => toInvite(invite, now))
    }),
    revoke: (id) =>
      Effect.gen(function* () {
        const scope = yield* Effect.service(HouseholdScope)
        const now = yield* DateTime.now
        const [hash, invite] = yield* Effect.fromOption(
          Option.fromNullishOr(
            [...state.invites].find(([, value]) => value.id === id && value.householdId === scope.householdId)
          )
        ).pipe(Effect.mapError(() => new InviteNotFound()))
        if (Option.isNone(invite.usedAt) && Option.isNone(invite.revokedAt)) {
          state.invites.set(hash, { ...invite, revokedAt: Option.some(now) })
        }
      }),
    preview: (tokenHash) =>
      Effect.sync(() =>
        Option.fromNullishOr(state.invites.get(tokenHash)).pipe(
          Option.map((invite) => ({
            household: view(invite.householdId).household,
            inviterName: state.members.get(invite.invitedBy)?.displayName ?? "",
            state: invite
          }))
        )
      ),
    accept: (tokenHash, memberId) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now
        const invite = yield* Effect.fromOption(Option.fromNullishOr(state.invites.get(tokenHash))).pipe(
          Effect.mapError(() => new InviteNotFound())
        )
        yield* Effect.fromResult(
          Result.mapError(checkOneTimeToken(invite, now), (reason) => new InviteUnusable({ reason }))
        )
        const member = yield* memberOrDie(memberId)
        if (Option.isSome(member.householdId)) {
          yield* Effect.fail(new AlreadyInHousehold())
        }
        state.invites.set(tokenHash, { ...invite, usedAt: Option.some(now) })
        member.householdId = Option.some(invite.householdId)
        return invite.householdId
      })
  })

  const telegram = TelegramLinkRepository.of({
    issue: (account) =>
      Effect.map(DateTime.now, (now) => {
        const token = randomBytes(32).toString("base64url")
        for (const [key, stored] of state.linkTokens) {
          if (stored.account.userId === account.userId) {
            state.linkTokens.delete(key)
          }
        }
        state.linkTokens.set(token, {
          account,
          expiresAt: DateTime.addDuration(now, telegramLinkLifetime),
          usedAt: Option.none(),
          revokedAt: Option.none()
        })
        return token
      }),
    preview: (token) =>
      Effect.sync(() =>
        Option.map(Option.fromNullishOr(state.linkTokens.get(token)), (stored) => ({
          account: stored.account,
          state: stored
        }))
      ),
    confirm: (token, memberId) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now
        const stored = yield* Effect.fromOption(Option.fromNullishOr(state.linkTokens.get(token))).pipe(
          Effect.mapError(() => new TelegramLinkNotFound())
        )
        yield* Effect.fromResult(
          Result.mapError(checkOneTimeToken(stored, now), (reason) => new TelegramLinkUnusable({ reason }))
        )
        if (state.links.has(stored.account.userId)) {
          yield* new TelegramAlreadyLinked()
        }
        state.links.set(stored.account.userId, { memberId, account: stored.account })
        state.linkTokens.set(token, { ...stored, usedAt: Option.some(now) })
        return stored.account
      }),
    memberFor: (userId) =>
      Effect.sync(() =>
        Option.flatMap(Option.fromNullishOr(state.links.get(userId)), (link) =>
          Option.map(Option.fromNullishOr(state.members.get(link.memberId)), (member) =>
            signedIn(link.memberId, member)
          )
        )
      ),
    list: (memberId) =>
      Effect.sync(() =>
        [...state.links.values()].filter((link) => link.memberId === memberId).map((link) => link.account)
      ),
    unlinkAccount: (userId) => Effect.sync(() => state.links.delete(userId)),
    unlink: (memberId, userId) =>
      state.links.get(userId)?.memberId === memberId
        ? Effect.sync(() => void state.links.delete(userId))
        : Effect.fail(new TelegramLinkNotFound())
  })

  /** The pictures a Member sees: their own, and those of the Members of their Household. */
  const visible = (viewer: MemberId) => {
    const household = Option.flatMap(Option.fromNullishOr(state.members.get(viewer)), (member) => member.householdId)
    return [...state.avatars].flatMap(([memberId, avatarId]) => {
      const owner = state.members.get(memberId)
      const shared =
        Option.isSome(household) && owner !== undefined && Option.contains(owner.householdId, household.value)
      return memberId === viewer || shared ? [{ memberId, avatarId }] : []
    })
  }
  const taking = (memberId: MemberId, change: () => void) =>
    Effect.sync(() => {
      const before = Option.fromNullishOr(state.avatars.get(memberId))
      change()
      return before
    })
  const avatars = AvatarRepository.of({
    visibleTo: (viewer) => Effect.sync(() => visible(viewer)),
    ownerFor: (viewer, avatarId) =>
      Effect.sync(() =>
        Option.map(
          Option.fromNullishOr(visible(viewer).find((picture) => picture.avatarId === avatarId)),
          (picture) => picture.memberId
        )
      ),
    replace: (memberId, avatarId) => taking(memberId, () => void state.avatars.set(memberId, avatarId)),
    remove: (memberId) => taking(memberId, () => void state.avatars.delete(memberId)),
    all: Effect.sync(() => new Set(state.avatars.values()))
  })

  return Layer.mergeAll(
    Layer.succeed(AvatarRepository, avatars),
    Layer.succeed(TelegramLinkRepository, telegram),
    Layer.succeed(MemberRepository, members),
    Layer.succeed(SessionRepository, sessions),
    Layer.succeed(SignInAttemptRepository, attempts),
    Layer.succeed(HouseholdRepository, households),
    Layer.succeed(InviteRepository, invites)
  )
}

/** A session for a Member made directly in the fake state, for endpoint tests that start signed in. */
export const addSession = (state: FakeState, memberId: MemberId, tokenHash: string) =>
  Effect.map(DateTime.now, (now) => {
    state.sessions.set(tokenHash, { memberId, expiresAt: DateTime.addDuration(now, Duration.days(1)) })
  })
