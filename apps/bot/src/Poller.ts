import { Context, DateTime, Deferred, Duration, Effect, Layer, Option, Schema } from "effect"
import { Bot } from "./Bot.ts"
import { PollHealth } from "./Health.ts"
import { type BotIdentity, isStale, route } from "./Router.ts"
import { telegramAnnotations, TelegramApi, type TelegramError } from "./telegram/TelegramApi.ts"
import { Update, UpdateId } from "./telegram/Update.ts"

/** Who the bot is, known once Telegram has first answered. */
export class Identity extends Context.Service<
  Identity,
  { readonly get: Effect.Effect<BotIdentity>; readonly set: (identity: BotIdentity) => Effect.Effect<void> }
>()("@refood/bot/Identity") {
  static readonly layer = Layer.effect(
    Identity,
    Effect.gen(function* () {
      const known = yield* Deferred.make<BotIdentity>()
      return Identity.of({
        get: Deferred.await(known),
        set: (identity) => Effect.asVoid(Deferred.succeed(known, identity))
      })
    })
  )
}

const maxBackoff = Duration.seconds(30)

/** How long to wait after the given number of failures in a row. */
export const backoff = (error: TelegramError, failures: number): Duration.Duration =>
  error._tag === "TelegramRateLimited"
    ? error.retryAfter
    : Duration.min(Duration.seconds(2 ** Math.min(failures - 1, 5)), maxBackoff)

const decodeId = Schema.decodeUnknownOption(UpdateId)
const decodeUpdate = Schema.decodeUnknownOption(Update)

/** Long polling, for as long as the fiber runs. A failure is counted, waited out and retried. */
export const poll = Effect.gen(function* () {
  const api = yield* TelegramApi
  const bot = yield* Bot
  const health = yield* PollHealth
  const identity = yield* Identity

  const untilAnswered = <A>(call: Effect.Effect<A, TelegramError>) =>
    Effect.gen(function* () {
      for (let failures = 1; ; failures++) {
        const result = yield* Effect.result(call)
        if (result._tag === "Success") {
          return result.success
        }
        yield* health.failed
        yield* Effect.logWarning("Polling Telegram failed").pipe(
          Effect.annotateLogs({ errorTag: result.failure._tag, failures, ...telegramAnnotations(result.failure) })
        )
        yield* Effect.sleep(backoff(result.failure, failures))
      }
    })

  const me = yield* untilAnswered(api.getMe)
  yield* identity.set(me)

  let offset = 0
  for (;;) {
    const updates = yield* untilAnswered(api.getUpdates(offset))
    yield* health.succeeded
    for (const raw of updates) {
      const id = decodeId(raw)
      if (Option.isSome(id)) {
        offset = Math.max(offset, id.value.update_id + 1)
      }
      const update = decodeUpdate(raw)
      if (Option.isNone(update)) {
        yield* Effect.logWarning("An update could not be read")
        continue
      }
      // What waited while the bot was down is answered like anything else, unless it is too old.
      if (isStale(update.value, yield* DateTime.now)) {
        yield* Effect.logInfo("An update was too old to answer")
        continue
      }
      const incoming = route(update.value, me)
      if (Option.isSome(incoming)) {
        yield* bot.dispatch(incoming.value)
      }
    }
  }
})
