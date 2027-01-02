// Tells a Member that their answer is ready when nobody saw it end (docs/ARCHITECTURE.md, "Notifications").
import { type EndedTurn, RunningTurns } from "@refood/agent"
import { MemberRepository } from "@refood/db"
import { type ChatThread, ChatThreadStore, clipText, type Locale, type PushNotice } from "@refood/domain"
import { Cause, Duration, Effect, Layer, Option, Scope, Stream } from "effect"
import { AnswersSeen } from "./AnswersSeen.ts"
import { PushSender } from "./PushSender.ts"

/** An answer is still worth telling of the next morning. */
const keepFor = Duration.hours(12)
/** Bytes of a title, far below what one push may hold, and more than a notification shows. */
const titleBytes = 400

const words = {
  en: {
    answered: "The chef has answered",
    failed: "The chef couldn’t answer",
    read: "Open the chat to read the answer.",
    again: "Open the chat to ask again."
  },
  uk: {
    answered: "Шеф відповів",
    failed: "Шеф не зміг відповісти",
    read: "Відкрийте чат, щоб прочитати відповідь.",
    again: "Відкрийте чат, щоб спитати ще раз."
  }
} satisfies Record<Locale, unknown>

/** What the notification says: how the turn ended and which chat it is, never a word of the answer. */
export const answerNotice =
  (ended: "answered" | "failed", thread: Pick<ChatThread, "id" | "title">) =>
  (locale: Locale): PushNotice => ({
    title: words[locale][ended],
    body: Option.match(thread.title, {
      onNone: () => words[locale][ended === "answered" ? "read" : "again"],
      onSome: (title) => clipText(title, titleBytes, { measure: "utf8", ellipsis: "…" })
    }),
    path: `/chat?thread=${thread.id}`,
    tag: `chat-${thread.id}`
  })

const endings = { Done: "answered", Failed: "failed", Stopped: undefined } as const satisfies Record<
  EndedTurn["outcome"]["_tag"],
  unknown
>

/**
 * Every turn that ends, each on its own fiber, so neither a turn nor another notice ever waits for
 * one. A page that is being looked at has `seenWithin` to say so.
 */
export const answerNoticesWith = (seenWithin: Duration.Duration) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const turns = yield* RunningTurns
      const seen = yield* AnswersSeen
      const push = yield* PushSender
      const members = yield* MemberRepository
      const threads = yield* ChatThreadStore
      const scope = yield* Effect.service(Scope.Scope)
      if (push.availability._tag === "Off") return

      const tell = Effect.fn("AnswerNotices.tell")(
        function* ({ outcome, turn: { memberId, threadId } }: EndedTurn) {
          const ended = endings[outcome._tag]
          // The Member stopped it, or lost the chat: nobody waits for an answer.
          if (ended === undefined) return
          if (yield* seen.within(memberId, threadId, seenWithin)) return
          const householdId = Option.flatMap(yield* members.find(memberId), (member) => member.householdId)
          if (Option.isNone(householdId)) return
          const thread = yield* threads.get({ memberId, householdId: householdId.value }, threadId)
          yield* push.send(memberId, { notice: answerNotice(ended, thread), keepFor })
        },
        Effect.catchTag("ChatThreadNotFound", () => Effect.void),
        Effect.catchCause((cause) =>
          Cause.hasInterrupts(cause) ? Effect.interrupt : Effect.logWarning("Telling of an answer failed")
        )
      )

      yield* turns.ended.pipe(
        Stream.runForEach((ended) => Effect.forkIn(tell(ended), scope)),
        Effect.forkScoped
      )
    })
  )
