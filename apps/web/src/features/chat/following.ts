// Following an answer the server writes, across every cut of the connection. The server gives a
// turn's events from the first each time, so the ones already seen are passed over.
import type { AgentEvent, ChatMessageId, ChatPhotoId, ChatThreadId, FollowEvent, Locale } from "@refood/domain"
import { Effect, Stream } from "effect"
import { ApiUnavailable } from "../../api/errors.ts"
import { lasting } from "../../api/lasting.ts"
import { withApi } from "../../api/WebApi.ts"

export type RunningAnswer = Extract<FollowEvent, { readonly _tag: "Running" }>

/** A message on its way. Its id makes sending it again safe. */
export interface Outgoing {
  readonly thread: ChatThreadId
  readonly id: ChatMessageId
  readonly text: string
  readonly photos: readonly ChatPhotoId[]
  readonly locale: Locale
}

const isLast = (event: AgentEvent): boolean =>
  event._tag === "Done" || event._tag === "Failed" || event._tag === "Stopped"

/** Hands on each event once, and its last always, whichever connection brought it. */
const onceEach = (onEvent: (event: AgentEvent) => void) => {
  let seen = 0
  return (heard: () => void) => {
    let index = 0
    return (event: AgentEvent) => {
      index += 1
      if (index <= seen && !isLast(event)) return
      seen = Math.max(seen, index)
      heard()
      onEvent(event)
    }
  }
}

/** Runs a stream until `take` answers with how it ended. One that stops before that was cut. */
const until = <A, End, E, R>(
  events: Stream.Stream<A, E, R>,
  take: (event: A) => End | undefined
): Effect.Effect<End, E | ApiUnavailable, R> =>
  Effect.suspend(() => {
    let end: End | undefined
    return events.pipe(
      Stream.tap((event) =>
        Effect.sync(() => {
          end = take(event)
        })
      ),
      Stream.takeUntil(() => end !== undefined),
      Stream.runDrain,
      Effect.flatMap(() =>
        end === undefined ? Effect.fail(new ApiUnavailable({ cause: "cut" })) : Effect.succeed(end)
      )
    )
  })

/**
 * Sends a message and follows its answer to the end: `over` once its last event was handed on, or
 * `stored` when the answer ended out of sight, so the thread's messages have it.
 */
export const answerTo = (message: Outgoing, onEvent: (event: AgentEvent) => void) =>
  withApi((api) => {
    const once = onceEach(onEvent)
    return lasting((heard) => {
      const hand = once(heard)
      return until(
        api.turn(message.thread, message.text, message.photos, message.locale, message.id),
        (event): "over" | "stored" | undefined => {
          if (event._tag === "Failed" && event.reason === "messageRepeated") return "stored"
          hand(event)
          return isLast(event) ? "over" : undefined
        }
      )
    })
  })

/**
 * Follows the answer being written in a thread, if there is one: `idle` without one, otherwise as
 * `answerTo`. `onRunning` is told once which message is being answered.
 */
export const followAnswer = (
  thread: ChatThreadId,
  onRunning: (running: RunningAnswer) => void,
  onEvent: (event: AgentEvent) => void
) =>
  withApi((api) => {
    const once = onceEach(onEvent)
    let answered: ChatMessageId | undefined
    return lasting((heard) => {
      const hand = once(heard)
      return until(api.follow(thread), (event): "idle" | "over" | "stored" | undefined => {
        switch (event._tag) {
          case "Idle":
            return answered === undefined ? "idle" : "stored"
          case "Running":
            if (answered === undefined) {
              answered = event.messageId
              onRunning(event)
            }
            // The answer that was followed is over, and another one runs.
            return answered === event.messageId ? undefined : "stored"
          case "Said":
            hand(event.event)
            return isLast(event.event) ? "over" : undefined
        }
      })
    })
  })

/** Stops the answer to a message, however long the server takes to be reached. */
export const stopAnswer = (thread: ChatThreadId, message: ChatMessageId) =>
  withApi((api) => lasting(() => api.stopTurn(thread, message)))
