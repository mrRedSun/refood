import { Effect, Option } from "effect"
import type { Incoming } from "./Router.ts"
import { escapeHtml } from "./Text.ts"
import {
  type Button,
  type MessageRef,
  telegramAnnotations,
  TelegramApi,
  type TelegramError
} from "./telegram/TelegramApi.ts"

// Sending that never fails a job: a reply that cannot be delivered is logged by its tag and dropped.

export const logFailure = (step: string) => (error: TelegramError) =>
  Effect.logWarning("A Telegram call failed").pipe(
    Effect.annotateLogs({ step, errorTag: error._tag, ...telegramAnnotations(error) })
  )

/** A message in the chat and topic the update came from. */
export const reply = (to: Incoming, html: string, buttons: readonly Button[] = []) =>
  Effect.flatMap(Effect.service(TelegramApi), (api) =>
    api.send({ chatId: to.chat.id, threadId: to.threadId, html, buttons }).pipe(
      Effect.map(Option.some),
      Effect.catch((error) => Effect.as(logFailure("send")(error), Option.none<MessageRef>()))
    )
  )

export const replyText = (to: Incoming, text: string) => Effect.asVoid(reply(to, escapeHtml(text)))

/** Shows "typing…" where the update came from for as long as `work` runs. */
export const whileTyping = <A, E, R>(to: Incoming, work: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Effect.service(TelegramApi), (api) =>
    Effect.raceFirst(
      work,
      // Telegram shows it for five seconds.
      api
        .typing(to.chat.id, to.threadId)
        .pipe(Effect.catch(logFailure("typing")), Effect.andThen(Effect.sleep("4 seconds")), Effect.forever)
    )
  )

/**
 * Puts the final answer where the status line is. When the edit fails, the answer goes out as a new
 * message, and when that fails too the status says so: it never stays on its last progress step.
 */
export const conclude = (
  to: Incoming,
  status: Option.Option<MessageRef>,
  html: string,
  buttons: readonly Button[],
  undeliverable: string
) =>
  Effect.gen(function* () {
    const api = yield* TelegramApi
    const sendNew = reply(to, html, buttons)
    if (Option.isNone(status)) {
      yield* sendNew
      return
    }
    const ref = status.value
    yield* api.edit(ref, html, buttons).pipe(
      Effect.catch((error) =>
        logFailure("finalEdit")(error).pipe(
          Effect.andThen(sendNew),
          Effect.flatMap((sent) =>
            api
              .edit(ref, escapeHtml(Option.isSome(sent) ? "↓" : undeliverable))
              .pipe(Effect.catch(logFailure("statusAfterFailure")))
          )
        )
      )
    )
  })
