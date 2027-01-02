import type { ChatThreadId, MemberId } from "@refood/domain"
import { Context, Deferred, type Duration, Effect, Layer, Option } from "effect"

/**
 * Whether a Member saw an answer end, by the word of a page that showed it. Only an answer that is
 * being asked about is remembered, in this process's memory, where its turn ran too.
 */
export class AnswersSeen extends Context.Service<
  AnswersSeen,
  {
    /** Waits until a page of the Member's says it showed the thread, and answers false when none did in time. */
    readonly within: (memberId: MemberId, threadId: ChatThreadId, limit: Duration.Duration) => Effect.Effect<boolean>
    /** A page of the signed-in Member's shows the thread, with its last answer. */
    readonly confirm: (memberId: MemberId, threadId: ChatThreadId) => Effect.Effect<void>
  }
>()("@refood/api/AnswersSeen") {
  static readonly layer = Layer.sync(AnswersSeen, () => {
    interface Waiter {
      readonly memberId: MemberId
      readonly threadId: ChatThreadId
      readonly seen: Deferred.Deferred<void>
    }
    const waiters = new Set<Waiter>()
    return AnswersSeen.of({
      within: (memberId, threadId, limit) =>
        Effect.acquireUseRelease(
          Effect.sync(() => {
            const waiter: Waiter = { memberId, threadId, seen: Deferred.makeUnsafe() }
            waiters.add(waiter)
            return waiter
          }),
          (waiter) => Effect.map(Effect.timeoutOption(Deferred.await(waiter.seen), limit), Option.isSome),
          (waiter) => Effect.sync(() => waiters.delete(waiter))
        ),
      confirm: (memberId, threadId) =>
        Effect.suspend(() =>
          Effect.forEach(
            [...waiters].filter((waiter) => waiter.memberId === memberId && waiter.threadId === threadId),
            (waiter) => Deferred.succeed(waiter.seen, undefined),
            { discard: true }
          )
        )
    })
  })
}
