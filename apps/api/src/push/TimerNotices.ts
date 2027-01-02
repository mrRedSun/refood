// Tells a Member that a cooking timer ended (docs/ARCHITECTURE.md, "Notifications").
import { CookingTimerRepository, type EndedTimer } from "@refood/db"
import { clipText, type Locale, type PushNotice, timerNoticeLimit } from "@refood/domain"
import { Cause, DateTime, Duration, Effect, FiberSet, Layer } from "effect"
import { PushSender } from "./PushSender.ts"
import { TimersRung } from "./TimersRung.ts"

/** How often the database is asked what has ended. */
export const lookEvery = Duration.seconds(1)
/** The pause after the database did not answer. */
const restAfterFailure = Duration.seconds(15)
/** A little longer than one push may take, so that an api that stops still sends what it took. */
const finishWithin = Duration.seconds(12)

/** Bytes of each text, which together stay well below what one push may hold. */
const titleBytes = 400
const bodyBytes = 1000

const words = {
  en: {
    over: "Time is up",
    dishOver: (dish: string) => `${dish}: time is up`,
    open: "Open refood to see what comes next."
  },
  uk: {
    over: "Час вийшов",
    dishOver: (dish: string) => `${dish}: час вийшов`,
    open: "Відкрийте refood, щоб побачити, що далі."
  }
} satisfies Record<Locale, unknown>

const pathOf = (at: EndedTimer["at"]): string => {
  switch (at._tag) {
    case "Page":
      return at.path
    case "MealPrep":
      return `/plan/meal-preps/${at.mealPrepId}/cook`
  }
}

const clipped = (text: string, limit: number): string => clipText(text, limit, { measure: "utf8", ellipsis: "…" })

/** What the notification says: which dish it is for, and what to do now. */
export const timerNotice =
  (timer: Pick<EndedTimer, "at" | "name" | "words">) =>
  (locale: Locale): PushNotice => {
    const { cue, dish } = timer.words
    const said = words[locale]
    return {
      title: clipped(dish === "" ? said.over : said.dishOver(dish), titleBytes),
      body: cue === "" ? said.open : clipped(cue, bodyBytes),
      path: pathOf(timer.at),
      // The timer's name and not its end, so a timer given more time takes the place of its older notice.
      tag: `timer-${timer.name}`
    }
  }

/**
 * Every timer that ends, out of the database, which also knows those set before this process began.
 * A browser that rang has `rangWithin` to say so. Each end is taken before it is sent, so a process
 * that dies between the two tells nobody of it, and nobody is ever told twice.
 */
export const timerNoticesWith = (rangWithin: Duration.Duration) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const timers = yield* CookingTimerRepository
      const rung = yield* TimersRung
      const push = yield* PushSender
      if (push.availability._tag === "Off") return

      const tell = Effect.fn("TimerNotices.tell")(function* (timer: EndedTimer) {
        const late = DateTime.distance(timer.dueAt, yield* DateTime.now)
        yield* push.send(timer.memberId, {
          notice: timerNotice(timer),
          keepFor: Duration.subtract(timerNoticeLimit, late),
          except: yield* rung.sessions(timer.memberId, timer.end)
        })
      })

      const sending = yield* FiberSet.make()
      yield* Effect.addFinalizer(() => Effect.timeoutOption(FiberSet.awaitEmpty(sending), finishWithin))

      // Not to be interrupted between taking an end and sending it. Each is sent on its own fiber, so
      // a push service that hangs holds up no other timer.
      const look = timers.takeEnded(rangWithin).pipe(
        Effect.flatMap(
          Effect.forEach((timer) => FiberSet.run(sending, Effect.interruptible(tell(timer))), { discard: true })
        ),
        Effect.uninterruptible,
        Effect.as(lookEvery),
        Effect.catchCause((cause) =>
          Cause.hasInterrupts(cause)
            ? Effect.interrupt
            : Effect.as(Effect.logWarning("Looking for ended timers failed"), restAfterFailure)
        )
      )
      yield* look.pipe(Effect.flatMap(Effect.sleep), Effect.forever, Effect.forkScoped)
    })
  )
