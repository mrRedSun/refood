// The chat turns and tapped changes that are running now, each of which goes on without its asker.
import {
  AgentEvent,
  type ChatCardId,
  type ChatMessageId,
  type ChatPhotoId,
  type ChatThreadId,
  type MemberId
} from "@refood/domain"
import { Context, Deferred, Duration, Effect, Layer, Option, PubSub, Scope, Stream } from "effect"

/** One turn as its followers need it: where it runs, whose it is, and what was asked. */
export interface RunningTurn {
  readonly threadId: ChatThreadId
  /** The thread's owner, who asked. */
  readonly memberId: MemberId
  readonly messageId: ChatMessageId
  readonly message: string
  readonly photos: readonly ChatPhotoId[]
}

/** How a turn ended: the last event its followers got. */
export type TurnOutcome = Extract<AgentEvent, { readonly _tag: "Done" | "Failed" | "Stopped" }>

export interface EndedTurn {
  readonly turn: RunningTurn
  readonly outcome: TurnOutcome
  /** The Members who were following it as it ended. */
  readonly followers: ReadonlySet<MemberId>
}

/** The turn that runs for the message now, or `Busy` while another message of the thread is being answered. */
export type Started =
  /** `events` as its asker follows them. Nobody has to read them for the turn to go on. */
  { readonly _tag: "Running"; readonly events: Stream.Stream<AgentEvent> } | { readonly _tag: "Busy" }

export interface FollowedTurn {
  readonly turn: RunningTurn
  /** Everything so far, then the rest. Without a last event when the follower lost access, or the process stops. */
  readonly events: Stream.Stream<AgentEvent>
}

/**
 * The longest a turn may run, whatever holds it. It is above the limits `AgentRuntime` sets for its
 * own parts, so it ends only a turn that those did not.
 */
const turnLimit = Duration.minutes(25)

/** Ended turns kept for a listener that is behind. */
const maxEnded = 256

const isOutcome = (event: AgentEvent): event is TurnOutcome =>
  event._tag === "Done" || event._tag === "Failed" || event._tag === "Stopped"

interface Follower {
  readonly memberId: MemberId
  readonly dismissed: Deferred.Deferred<void>
}

/** A run's events so far and who reads them. Changed only between two steps of a fiber, so no reader sees half. */
interface Run {
  readonly events: readonly AgentEvent[]
  readonly followers: Set<Follower>
  /** Every ending of access so far, so one that came between `follow` and the first read still counts. */
  readonly dismissals: ((memberId: MemberId) => boolean)[]
  readonly write: (event: AgentEvent) => void
  readonly close: () => void
  readonly isClosed: () => boolean
  /** Waits until there is more to read, or the run is closed. */
  readonly more: Effect.Effect<void>
}

const makeRun = (): Run => {
  const events: AgentEvent[] = []
  let closed = false
  let more: Deferred.Deferred<void> = Deferred.makeUnsafe()
  const wake = () => {
    const waiting = more
    more = Deferred.makeUnsafe()
    Deferred.doneUnsafe(waiting, Effect.void)
  }
  return {
    events,
    followers: new Set(),
    dismissals: [],
    write: (event) => {
      events.push(event)
      wake()
    },
    close: () => {
      closed = true
      wake()
    },
    isClosed: () => closed,
    more: Effect.suspend(() => Deferred.await(more))
  }
}

/** All of a run's events from the first. Each follower reads at its own pace and holds nobody up. */
const eventsOf = (run: Run): Stream.Stream<AgentEvent> => {
  const from = (position: number): Effect.Effect<readonly [readonly AgentEvent[], Option.Option<number>]> =>
    Effect.suspend(() => {
      if (run.events.length > position) {
        return Effect.succeed([run.events.slice(position), Option.some(run.events.length)] as const)
      }
      if (run.isClosed()) return Effect.succeed([[], Option.none<number>()] as const)
      return Effect.andThen(run.more, from(position))
    })
  return Stream.paginate(0, from)
}

const followedBy = (run: Run, memberId: MemberId): Stream.Stream<AgentEvent> => {
  const before = run.dismissals.length
  return Stream.unwrap(
    Effect.gen(function* () {
      if (run.dismissals.slice(before).some((lostAccess) => lostAccess(memberId))) return Stream.empty
      const follower: Follower = { memberId, dismissed: Deferred.makeUnsafe() }
      yield* Effect.acquireRelease(
        Effect.sync(() => run.followers.add(follower)),
        () => Effect.sync(() => run.followers.delete(follower))
      )
      return eventsOf(run).pipe(Stream.interruptWhen(Deferred.await(follower.dismissed)))
    })
  )
}

const dismiss = (run: Run, lostAccess: (memberId: MemberId) => boolean) =>
  Effect.suspend(() => {
    run.dismissals.push(lostAccess)
    return Effect.forEach(
      [...run.followers].filter((follower) => lostAccess(follower.memberId)),
      (follower) => Deferred.succeed(follower.dismissed, undefined),
      { discard: true }
    )
  })

interface ThreadRun extends Run {
  readonly turn: RunningTurn
  readonly stop: Deferred.Deferred<void>
  readonly ended: Deferred.Deferred<void>
}

/**
 * Owns every running turn from its start to its end. A connection only follows one: it comes and
 * goes, and the turn goes on. It ends by itself, when its owner stops it, at its time limit, or with
 * the process, which still lets the runtime keep what was said.
 *
 * It decides nothing about who may read a thread. A caller checks that before `start`, and after
 * `follow` but before reading its events, and calls `dismissOthers` or `endAccess` once that changed.
 * In that order no change of access falls between the check and the reading.
 */
export class RunningTurns extends Context.Service<
  RunningTurns,
  {
    /**
     * Starts the turn of a message, unless its thread has one. The same message again is the same
     * turn. `events` is run once, for the whole turn, so a share of the model it takes is held
     * until the turn ends, and is free again before a follower hears of the end.
     */
    readonly start: (turn: RunningTurn, events: Stream.Stream<AgentEvent>) => Effect.Effect<Started>
    /** The thread's running turn, for a Member who may read the thread. */
    readonly follow: (threadId: ChatThreadId, memberId: MemberId) => Effect.Effect<Option.Option<FollowedTurn>>
    /**
     * Stops the Member's own turn in a thread, and waits until what was said is kept. Given a
     * message, only that message's turn. Another Member's turn goes on.
     */
    readonly stop: (threadId: ChatThreadId, memberId: MemberId, messageId?: ChatMessageId) => Effect.Effect<void>
    /** Ends every other Member's following of a thread, as when it is no longer shared. */
    readonly dismissOthers: (threadId: ChatThreadId, owner: MemberId) => Effect.Effect<void>
    /**
     * Ends all a Member has here, as when they leave the Household: their turns stop, and they
     * follow nobody's. A change they already tapped runs to its end.
     */
    readonly endAccess: (memberId: MemberId) => Effect.Effect<void>
    /** Runs a tapped change to its end, whether or not the answered stream is read. */
    readonly apply: (
      cardId: Option.Option<ChatCardId>,
      memberId: MemberId,
      events: Stream.Stream<AgentEvent>
    ) => Effect.Effect<Stream.Stream<AgentEvent>>
    /** The cards whose proposed change is being applied now. */
    readonly applying: Effect.Effect<ReadonlySet<ChatCardId>>
    /** How many turns and tapped changes run now. */
    readonly count: Effect.Effect<number>
    /** Each turn as it ends, from when the stream is first read. */
    readonly ended: Stream.Stream<EndedTurn>
  }
>()("@refood/agent/RunningTurns") {
  static readonly layerWith = (limit: Duration.Duration) =>
    Layer.effect(
      RunningTurns,
      Effect.gen(function* () {
        const scope = yield* Effect.service(Scope.Scope)
        const turns = new Map<ChatThreadId, ThreadRun>()
        const applying = new Map<Run, { readonly cardId: Option.Option<ChatCardId>; readonly memberId: MemberId }>()
        const endings = yield* PubSub.sliding<EndedTurn>(maxEnded)

        /** Runs the events into the run, all but the last, which it answers once they are over. */
        const pump = (run: Run, events: Stream.Stream<AgentEvent>, stopped: Effect.Effect<void>) =>
          Effect.suspend(() => {
            let outcome: TurnOutcome | undefined
            // A turn that got to its own end keeps it, whatever ended the wait for it.
            const or = (other: TurnOutcome) => () => outcome ?? other
            return events.pipe(
              Stream.runForEach((event) =>
                Effect.sync(() => {
                  if (isOutcome(event)) outcome = event
                  else run.write(event)
                })
              ),
              Effect.map(or(AgentEvent.cases.Failed.make({ reason: "replyIncomplete" }))),
              Effect.timeoutOrElse({
                duration: limit,
                orElse: () =>
                  Effect.map(
                    Effect.logWarning("A turn was ended at its time limit"),
                    or(AgentEvent.cases.Failed.make({ reason: "timedOut" }))
                  )
              }),
              Effect.raceFirst(Effect.map(stopped, or(AgentEvent.cases.Stopped.make({})))),
              Effect.catchDefect((defect) =>
                Effect.as(
                  Effect.logError("A turn crashed", {
                    error: defect instanceof Error ? defect.name : typeof defect
                  }),
                  AgentEvent.cases.Failed.make({ reason: "storageUnavailable" })
                )
              )
            )
          })

        const start = (turn: RunningTurn, events: Stream.Stream<AgentEvent>) =>
          Effect.suspend((): Effect.Effect<Started> => {
            const running = turns.get(turn.threadId)
            if (running !== undefined) {
              return Effect.succeed(
                running.turn.messageId === turn.messageId && running.turn.memberId === turn.memberId
                  ? { _tag: "Running", events: followedBy(running, turn.memberId) }
                  : { _tag: "Busy" }
              )
            }
            const run: ThreadRun = {
              ...makeRun(),
              turn,
              stop: Deferred.makeUnsafe(),
              ended: Deferred.makeUnsafe()
            }
            turns.set(turn.threadId, run)
            return pump(run, events, Deferred.await(run.stop)).pipe(
              // The thread is free before anybody hears of the end, so the next message can follow at once.
              Effect.flatMap((outcome) =>
                Effect.suspend(() => {
                  const followers = new Set([...run.followers].map((follower) => follower.memberId))
                  turns.delete(turn.threadId)
                  run.write(outcome)
                  return PubSub.publish(endings, { turn, outcome, followers })
                })
              ),
              Effect.ensuring(
                Effect.suspend(() => {
                  turns.delete(turn.threadId)
                  run.close()
                  return Deferred.succeed(run.ended, undefined)
                })
              ),
              Effect.forkIn(scope),
              Effect.as({ _tag: "Running", events: followedBy(run, turn.memberId) } as const)
            )
          }).pipe(Effect.uninterruptible)

        const halt = (run: ThreadRun) =>
          Effect.andThen(Deferred.succeed(run.stop, undefined), Deferred.await(run.ended))

        return RunningTurns.of({
          start,
          follow: (threadId, memberId) =>
            Effect.sync(() =>
              Option.map(Option.fromUndefinedOr(turns.get(threadId)), (run) => ({
                turn: run.turn,
                events: followedBy(run, memberId)
              }))
            ),
          stop: (threadId, memberId, messageId) =>
            Effect.suspend(() => {
              const run = turns.get(threadId)
              return run?.turn.memberId !== memberId || (messageId !== undefined && run.turn.messageId !== messageId)
                ? Effect.void
                : halt(run)
            }),
          dismissOthers: (threadId, owner) =>
            Effect.suspend(() => {
              const run = turns.get(threadId)
              return run === undefined ? Effect.void : dismiss(run, (memberId) => memberId !== owner)
            }),
          endAccess: (memberId) =>
            Effect.suspend(() =>
              Effect.andThen(
                Effect.forEach(
                  [...turns.values(), ...applying.keys()],
                  (run) => dismiss(run, (id) => id === memberId),
                  {
                    discard: true
                  }
                ),
                Effect.forEach(
                  [...turns.values()].filter((run) => run.turn.memberId === memberId),
                  halt,
                  { concurrency: "unbounded", discard: true }
                )
              )
            ),
          apply: (cardId, memberId, events) =>
            Effect.suspend(() => {
              const run = makeRun()
              applying.set(run, { cardId, memberId })
              return pump(run, events, Effect.never).pipe(
                Effect.ensuring(Effect.sync(() => applying.delete(run))),
                Effect.map((outcome) => {
                  run.write(outcome)
                }),
                Effect.ensuring(
                  Effect.sync(() => {
                    run.close()
                  })
                ),
                Effect.forkIn(scope),
                Effect.as(followedBy(run, memberId))
              )
            }).pipe(Effect.uninterruptible),
          applying: Effect.sync(() => new Set([...applying.values()].flatMap(({ cardId }) => Option.toArray(cardId)))),
          count: Effect.sync(() => turns.size + applying.size),
          ended: Stream.fromPubSub(endings)
        })
      })
    )

  static readonly layer = RunningTurns.layerWith(turnLimit)
}
