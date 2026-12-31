import { TelegramLinkRepository } from "@refood/db"
import { type Locale, telegramLinkLifetime, type TelegramUserId } from "@refood/domain"
import { Context, DateTime, Duration, Effect, FiberMap, Layer, Option, Schedule } from "effect"
import { logFailure, reply, replyText } from "./Delivery.ts"
import { messages } from "./Messages.ts"
import type { Incoming } from "./Router.ts"
import { escapeHtml } from "./Text.ts"
import { TelegramApi } from "./telegram/TelegramApi.ts"

const maxPending = 500

/**
 * Gets an unlinked sender to the confirm page. The link is bound to their Telegram user id and is
 * only ever sent to their private chat: in a group, another person could open it and tie their own
 * refood account to the sender's Telegram.
 */
export class Linking extends Context.Service<
  Linking,
  {
    readonly prompt: (to: Incoming, locale: Locale) => Effect.Effect<void>
    /** Forgets the pending link, after `/unlink`. */
    readonly forget: (userId: TelegramUserId) => Effect.Effect<void>
  }
>()("@refood/bot/Linking") {
  static readonly layerWith = (settings: {
    readonly publicUrl: string
    readonly botUsername: Effect.Effect<string>
    readonly checkEvery: Duration.Duration
  }) =>
    Layer.effect(
      Linking,
      Effect.gen(function* () {
        const links = yield* TelegramLinkRepository
        const api = yield* TelegramApi
        const withApi = Effect.provideService(TelegramApi, api)
        // One watcher per unlinked sender, which tells them once the Member has confirmed.
        const watchers = yield* FiberMap.make<TelegramUserId>()
        // A second message gets the same link, so it does not cancel the first.
        const pending = new Map<TelegramUserId, { readonly url: string; readonly expiresAt: DateTime.Utc }>()

        const watch = (to: Incoming, locale: Locale) =>
          links.memberFor(to.sender.userId).pipe(
            Effect.repeat({ schedule: Schedule.spaced(settings.checkEvery), until: Option.isSome }),
            Effect.timeoutOption(telegramLinkLifetime),
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.void,
                onSome: () =>
                  api
                    .send({
                      chatId: to.sender.userId,
                      threadId: Option.none(),
                      html: escapeHtml(messages[locale].linked)
                    })
                    .pipe(Effect.asVoid, Effect.catch(logFailure("linked")))
              })
            ),
            Effect.ensuring(Effect.sync(() => pending.delete(to.sender.userId)))
          )

        const evictExpired = (now: DateTime.Utc) => {
          for (const [userId, entry] of pending) {
            if (!DateTime.isLessThan(now, entry.expiresAt)) {
              pending.delete(userId)
            }
          }
        }

        const linkFor = Effect.fnUntraced(function* (to: Incoming) {
          const now = yield* DateTime.now
          const known = pending.get(to.sender.userId)
          if (known !== undefined && DateTime.isLessThan(now, known.expiresAt)) {
            return Option.some(known.url)
          }
          if (pending.size >= maxPending) {
            evictExpired(now)
          }
          if (pending.size >= maxPending) {
            return Option.none<string>()
          }
          const token = yield* links.issue(to.sender)
          const url = new URL(`/telegram/link/${token}`, settings.publicUrl).href
          // A minute short of the token's life, so a resent link still has time to be used.
          const expiresAt = DateTime.addDuration(now, Duration.subtract(telegramLinkLifetime, Duration.minutes(1)))
          pending.set(to.sender.userId, { url, expiresAt })
          return Option.some(url)
        })

        const prompt = (to: Incoming, locale: Locale) =>
          Effect.gen(function* () {
            const text = messages[locale]
            const url = yield* linkFor(to)
            if (Option.isNone(url)) {
              yield* withApi(replyText(to, text.busy))
              return
            }
            const delivered = yield* api
              .send({
                chatId: to.sender.userId,
                threadId: to.chat.kind === "private" ? to.threadId : Option.none(),
                html: escapeHtml(text.linkPrompt(url.value))
              })
              .pipe(
                Effect.as(true),
                Effect.catch((error) => Effect.as(logFailure("linkPrompt")(error), false))
              )
            if (delivered) {
              yield* FiberMap.run(watchers, to.sender.userId, watch(to, locale), { onlyIfMissing: true })
            } else {
              pending.delete(to.sender.userId)
            }
            if (to.chat.kind === "group") {
              const username = yield* settings.botUsername
              yield* withApi(
                reply(
                  to,
                  escapeHtml(
                    delivered ? text.linkSentPrivately : text.linkOpenPrivately(`https://t.me/${username}?start=link`)
                  )
                )
              )
            }
          })

        const forget = (userId: TelegramUserId) =>
          Effect.andThen(
            FiberMap.remove(watchers, userId),
            Effect.sync(() => void pending.delete(userId))
          )

        return Linking.of({ prompt, forget })
      })
    )
}
