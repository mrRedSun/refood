import { TelegramLinkRepository } from "@refood/db"
import { type Locale, telegramLinkLifetime, type TelegramUserId } from "@refood/domain"
import { Context, DateTime, Duration, Effect, FiberMap, Layer, Option, Schedule } from "effect"
import { logFailure, reply } from "./Delivery.ts"
import { messages } from "./Messages.ts"
import type { Incoming } from "./Router.ts"
import { escapeHtml } from "./Text.ts"
import { type Button, TelegramApi } from "./telegram/TelegramApi.ts"

const maxPending = 500

interface Pending {
  readonly url: string
  readonly expiresAt: DateTime.Utc
}

/**
 * Gets an unlinked sender to the confirm page. The link is bound to their Telegram user id and is
 * only ever sent to their private chat: in a group, another person could open it and tie their own
 * refood account to the sender's Telegram.
 */
export class Linking extends Context.Service<
  Linking,
  {
    /** Says how to link, with the buttons for it. Every unlinked sender's message gets this. */
    readonly prompt: (to: Incoming, locale: Locale) => Effect.Effect<void>
    /** Answers when refood itself failed, so that no message is met with silence. */
    readonly apologize: (to: Incoming, locale: Locale) => Effect.Effect<void>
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
        const pending = new Map<TelegramUserId, Pending>()
        // The web app's Profile screen, which lists a Member's connections.
        const connections = new URL("/profile", settings.publicUrl).href

        /**
         * A message with link buttons. Telegram refuses a button whose address it cannot open, such
         * as a development one, and then the addresses go out as text instead.
         */
        const sendWithLinks = (
          chatId: number,
          threadId: Option.Option<number>,
          sentence: string,
          buttons: readonly { readonly text: string; readonly url: string }[]
        ) =>
          api.send({ chatId, threadId, html: escapeHtml(sentence), buttons }).pipe(
            Effect.catchIf(
              (error) => error._tag === "TelegramRejected" && error.reason === "other",
              () =>
                api.send({
                  chatId,
                  threadId,
                  html: escapeHtml([sentence, ...buttons.map((button) => `${button.text}: ${button.url}`)].join("\n\n"))
                })
            )
          )

        const watch = (to: Incoming, locale: Locale) =>
          links.memberFor(to.sender.userId).pipe(
            Effect.repeat({ schedule: Schedule.spaced(settings.checkEvery), until: Option.isSome }),
            Effect.timeoutOption(telegramLinkLifetime),
            Effect.flatMap((linked) => {
              // Spent or expired: the next prompt gets a new link.
              pending.delete(to.sender.userId)
              return Option.isNone(linked)
                ? Effect.void
                : api
                    .send({
                      chatId: to.sender.userId,
                      threadId: to.chat.kind === "private" ? to.threadId : Option.none(),
                      html: escapeHtml(messages[locale].linked)
                    })
                    .pipe(Effect.asVoid, Effect.catch(logFailure("linked")))
            })
          )

        /** Room for one more, at the cost of the oldest pending link's watcher. */
        const makeRoom = Effect.suspend(() => {
          const [oldest] = pending.keys()
          if (pending.size < maxPending || oldest === undefined) {
            return Effect.void
          }
          pending.delete(oldest)
          return FiberMap.remove(watchers, oldest)
        })

        const linkFor = Effect.fnUntraced(function* (to: Incoming) {
          const now = yield* DateTime.now
          const known = pending.get(to.sender.userId)
          if (known !== undefined && DateTime.isLessThan(now, known.expiresAt)) {
            return known.url
          }
          yield* makeRoom
          const token = yield* links.issue(to.sender)
          const url = new URL(`/telegram/link/${token}`, settings.publicUrl).href
          // A minute short of the token's life, so a resent link still has time to be used.
          const expiresAt = DateTime.addDuration(now, Duration.subtract(telegramLinkLifetime, Duration.minutes(1)))
          pending.set(to.sender.userId, { url, expiresAt })
          return url
        })

        const prompt = (to: Incoming, locale: Locale) =>
          Effect.gen(function* () {
            const text = messages[locale]
            const url = yield* linkFor(to)
            const buttons = [
              { text: text.linkButton, url },
              { text: text.connectionsButton, url: connections }
            ]
            const delivered = yield* sendWithLinks(
              to.sender.userId,
              to.chat.kind === "private" ? to.threadId : Option.none(),
              text.linkPrompt,
              buttons
            ).pipe(
              Effect.as(true),
              Effect.catch((error) => Effect.as(logFailure("linkPrompt")(error), false))
            )
            if (delivered) {
              // Replaces an earlier watcher, so word of the link goes to the latest thread.
              yield* FiberMap.run(watchers, to.sender.userId, watch(to, locale))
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

        const apologize = (to: Incoming, locale: Locale) => {
          const text = messages[locale]
          const buttons: readonly Button[] =
            to.chat.kind === "private" ? [{ text: text.connectionsButton, url: connections }] : []
          return api
            .send({ chatId: to.chat.id, threadId: to.threadId, html: escapeHtml(text.somethingWrong), buttons })
            .pipe(Effect.asVoid, Effect.catch(logFailure("apology")))
        }

        const forget = (userId: TelegramUserId) =>
          Effect.andThen(
            FiberMap.remove(watchers, userId),
            Effect.sync(() => void pending.delete(userId))
          )

        return Linking.of({ prompt, apologize, forget })
      })
    )
}
