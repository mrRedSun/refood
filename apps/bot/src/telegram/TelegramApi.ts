import { causeOfStatus, outageAnnotations, ServiceCause, userAgent } from "@refood/domain"
import { Context, Data, Duration, Effect, Layer, Option, Redacted, Schedule, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"

/** Telegram asked to slow down, and for how long. */
export class TelegramRateLimited extends Data.TaggedError("TelegramRateLimited")<{
  readonly retryAfter: Duration.Duration
}> {}

/** Telegram refused the request. `forbidden` is a user who has not started, or has blocked, the bot. */
export class TelegramRejected extends Data.TaggedError("TelegramRejected")<{
  readonly code: number
  readonly reason: "forbidden" | "notModified" | "threadGone" | "other"
}> {}

/**
 * No usable answer. It carries no cause on purpose: the HTTP client's errors hold the request URL,
 * and the URL holds the bot token.
 */
export class TelegramUnreachable extends Data.TaggedError("TelegramUnreachable")<{
  /** Set when an answer did arrive, and could not be used. */
  readonly status?: number | undefined
}> {}

export type TelegramError = TelegramRateLimited | TelegramRejected | TelegramUnreachable

/** Whose side a failed call is on. */
export const telegramCause = (error: TelegramError): ServiceCause => {
  switch (error._tag) {
    case "TelegramRateLimited":
      return ServiceCause.cases.Busy.make({ retryAfterSeconds: Math.ceil(Duration.toSeconds(error.retryAfter)) })
    case "TelegramRejected":
      return error.reason === "forbidden" ? ServiceCause.cases.NeedsMember.make({}) : causeOfStatus(error.code)
    case "TelegramUnreachable":
      return error.status === undefined ? ServiceCause.cases.Silent.make({}) : causeOfStatus(error.status)
  }
}

/** The log fields of a failed call. The error holds no address, which would hold the bot token. */
export const telegramAnnotations = (error: TelegramError) =>
  outageAnnotations(
    "telegram",
    telegramCause(error),
    error._tag === "TelegramRejected" ? error.code : error._tag === "TelegramUnreachable" ? error.status : undefined
  )

export class FileTooLarge extends Data.TaggedError("FileTooLarge") {}

export type Button = { readonly text: string; readonly data: string } | { readonly text: string; readonly url: string }

export interface Outgoing {
  readonly chatId: number
  readonly threadId: Option.Option<number>
  /** Telegram HTML. */
  readonly html: string
  readonly buttons?: readonly Button[]
}

export interface Picture {
  readonly chatId: number
  readonly threadId: Option.Option<number>
  /** A stored image, which is WebP. */
  readonly bytes: Uint8Array
  /** Telegram HTML, at most 1024 units. */
  readonly caption: string
}

export interface MessageRef {
  readonly chatId: number
  readonly messageId: number
}

export class TelegramApi extends Context.Service<
  TelegramApi,
  {
    readonly getMe: Effect.Effect<{ readonly id: number; readonly username: string }, TelegramError>
    /** A long poll. The updates are not parsed here, so one odd update cannot fail the batch. */
    readonly getUpdates: (offset: number) => Effect.Effect<readonly unknown[], TelegramError>
    /**
     * Waits out rate limits, a few times. A message for a thread that was deleted meanwhile goes to
     * the chat without one.
     */
    readonly send: (message: Outgoing) => Effect.Effect<MessageRef, TelegramError>
    /** As `send`, for a picture with its caption. */
    readonly sendPhoto: (picture: Picture) => Effect.Effect<void, TelegramError>
    /** Waits out rate limits, a few times. Editing to the same text is a success. */
    readonly edit: (ref: MessageRef, html: string, buttons?: readonly Button[]) => Effect.Effect<void, TelegramError>
    /** One attempt: a progress line that is late is worth nothing. */
    readonly editOnce: (ref: MessageRef, html: string) => Effect.Effect<void, TelegramError>
    readonly answerCallback: (callbackId: string, text: string) => Effect.Effect<void, TelegramError>
    /** Shows "typing…" in the chat or its thread, for five seconds or until a message arrives. */
    readonly typing: (chatId: number, threadId: Option.Option<number>) => Effect.Effect<void, TelegramError>
    readonly download: (fileId: string, maxBytes: number) => Effect.Effect<Uint8Array, TelegramError | FileTooLarge>
  }
>()("@refood/bot/TelegramApi") {}

export interface TelegramApiSettings {
  readonly apiUrl: string
  readonly token: Redacted.Redacted
}

/** Seconds Telegram holds a `getUpdates` call open when there is nothing to deliver. */
export const longPollSeconds = 50

/** The longest rate limit the bot waits out. A longer one fails the call. */
const maxRetryAfter = Duration.seconds(60)

const Reply = Schema.Struct({
  ok: Schema.Boolean,
  result: Schema.optionalKey(Schema.Unknown),
  error_code: Schema.optionalKey(Schema.Int),
  description: Schema.optionalKey(Schema.String),
  parameters: Schema.optionalKey(Schema.Struct({ retry_after: Schema.optionalKey(Schema.Number) }))
})

const failureOf = (reply: typeof Reply.Type): TelegramRateLimited | TelegramRejected => {
  const retryAfter = reply.parameters?.retry_after
  const code = reply.error_code ?? 0
  if (code === 429 || retryAfter !== undefined) {
    return new TelegramRateLimited({ retryAfter: Duration.seconds(retryAfter ?? 1) })
  }
  const description = reply.description ?? ""
  const reason =
    code === 403
      ? "forbidden"
      : description.includes("message is not modified")
        ? "notModified"
        : description.includes("message thread not found")
          ? "threadGone"
          : "other"
  return new TelegramRejected({ code, reason })
}

const threadOf = (threadId: Option.Option<number>) =>
  Option.match(threadId, { onNone: () => ({}), onSome: (id) => ({ message_thread_id: id }) })

/** Retries only a rate limit, which Telegram answers before it acts, so nothing is sent twice. */
const waitingOutLimits = <A, R>(call: Effect.Effect<A, TelegramError, R>) =>
  call.pipe(
    Effect.retry({
      while: (error) =>
        error._tag === "TelegramRateLimited" && Duration.isLessThanOrEqualTo(error.retryAfter, maxRetryAfter),
      schedule: Schedule.recurs(3).pipe(
        Schedule.setInputType<TelegramError>(),
        Schedule.modifyDelay(({ input }) =>
          Effect.succeed(input._tag === "TelegramRateLimited" ? input.retryAfter : Duration.zero)
        )
      )
    })
  )

const keyboard = (buttons: readonly Button[] = []) => ({
  // A row each, so no label is cut short on a phone.
  inline_keyboard: buttons.map((button) => [
    "url" in button ? { text: button.text, url: button.url } : { text: button.text, callback_data: button.data }
  ])
})

const Me = Schema.Struct({ id: Schema.Int, username: Schema.String })
const Sent = Schema.Struct({ message_id: Schema.Int })
const File = Schema.Struct({ file_path: Schema.String, file_size: Schema.optionalKey(Schema.Int) })

export const TelegramApiLive = (settings: TelegramApiSettings) =>
  Layer.effect(
    TelegramApi,
    Effect.gen(function* () {
      const client = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(HttpClientRequest.setHeader("user-agent", userAgent))
      )
      const base = settings.apiUrl.replace(/\/$/u, "")
      const token = () => Redacted.value(settings.token)
      // No spans: a request's URL holds the token.
      const untraced = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.provideService(effect, HttpClient.TracerDisabledWhen, () => true)

      /** One call of `method`, whose request body the caller has put on `request`. */
      const call = <S extends Schema.Top & { readonly DecodingServices: never }>(
        method: string,
        body: (request: HttpClientRequest.HttpClientRequest) => HttpClientRequest.HttpClientRequest,
        result: S,
        timeout: Duration.Input
      ): Effect.Effect<S["Type"], TelegramError> =>
        body(HttpClientRequest.post(`${base}/bot${token()}/${method}`)).pipe(
          client.execute,
          Effect.flatMap((response) =>
            HttpClientResponse.schemaBodyJson(Reply)(response).pipe(
              Effect.mapError(() => new TelegramUnreachable({ status: response.status }))
            )
          ),
          Effect.timeout(timeout),
          untraced,
          Effect.mapError((error) => (error._tag === "TelegramUnreachable" ? error : new TelegramUnreachable({}))),
          Effect.flatMap((reply): Effect.Effect<S["Type"], TelegramError> =>
            reply.ok
              ? Schema.decodeUnknownEffect(result)(reply.result).pipe(
                  Effect.mapError(() => new TelegramUnreachable({ status: 200 }))
                )
              : Effect.fail(failureOf(reply))
          )
        )

      const attempt = <S extends Schema.Top & { readonly DecodingServices: never }>(
        method: string,
        body: Readonly<Record<string, unknown>>,
        result: S,
        timeout: Duration.Input = "15 seconds"
      ): Effect.Effect<S["Type"], TelegramError> =>
        call(method, HttpClientRequest.bodyJsonUnsafe(body), result, timeout)

      const getMe = attempt("getMe", {}, Me)

      const getUpdates = (offset: number) =>
        attempt(
          "getUpdates",
          { offset, timeout: longPollSeconds, limit: 50, allowed_updates: ["message", "callback_query"] },
          Schema.Array(Schema.Unknown),
          Duration.seconds(longPollSeconds + 10)
        )

      const sendTo = (message: Outgoing, threadId: Option.Option<number>) =>
        waitingOutLimits(
          attempt(
            "sendMessage",
            {
              chat_id: message.chatId,
              ...threadOf(threadId),
              text: message.html,
              parse_mode: "HTML",
              link_preview_options: { is_disabled: true },
              reply_markup: keyboard(message.buttons)
            },
            Sent
          )
        )

      /** A message for a thread that was deleted meanwhile goes to the chat without one. */
      const inThread = <A>(
        threadId: Option.Option<number>,
        sendTo: (threadId: Option.Option<number>) => Effect.Effect<A, TelegramError>
      ) =>
        sendTo(threadId).pipe(
          Effect.catchIf(
            (error) => error._tag === "TelegramRejected" && error.reason === "threadGone",
            () => sendTo(Option.none())
          )
        )

      const send = (message: Outgoing) =>
        inThread(message.threadId, (threadId) => sendTo(message, threadId)).pipe(
          Effect.map((sent) => ({ chatId: message.chatId, messageId: sent.message_id }))
        )

      const sendPhoto = (picture: Picture) =>
        inThread(picture.threadId, (threadId) => {
          const form = new FormData()
          form.set("chat_id", picture.chatId.toString())
          if (Option.isSome(threadId)) {
            form.set("message_thread_id", threadId.value.toString())
          }
          form.set("caption", picture.caption)
          form.set("parse_mode", "HTML")
          form.set("photo", new Blob([new Uint8Array(picture.bytes)], { type: "image/webp" }), "photo.webp")
          return waitingOutLimits(call("sendPhoto", HttpClientRequest.bodyFormData(form), Sent, "30 seconds"))
        }).pipe(Effect.asVoid)

      const typing = (chatId: number, threadId: Option.Option<number>) =>
        attempt(
          "sendChatAction",
          { chat_id: chatId, ...threadOf(threadId), action: "typing" },
          Schema.Unknown,
          "5 seconds"
        ).pipe(Effect.asVoid)

      const editOnce = (ref: MessageRef, html: string, buttons?: readonly Button[]) =>
        attempt(
          "editMessageText",
          {
            chat_id: ref.chatId,
            message_id: ref.messageId,
            text: html,
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            reply_markup: keyboard(buttons)
          },
          Schema.Unknown
        ).pipe(
          Effect.asVoid,
          Effect.catchIf(
            (error) => error._tag === "TelegramRejected" && error.reason === "notModified",
            () => Effect.void
          )
        )

      const edit = (ref: MessageRef, html: string, buttons?: readonly Button[]) =>
        waitingOutLimits(editOnce(ref, html, buttons))

      const answerCallback = (callbackId: string, text: string) =>
        attempt("answerCallbackQuery", { callback_query_id: callbackId, text }, Schema.Unknown).pipe(Effect.asVoid)

      const download = Effect.fn("TelegramApi.download")(function* (fileId: string, maxBytes: number) {
        const file = yield* waitingOutLimits(attempt("getFile", { file_id: fileId }, File))
        if ((file.file_size ?? 0) > maxBytes) {
          yield* new FileTooLarge()
        }
        const bytes = yield* client.execute(HttpClientRequest.get(`${base}/file/bot${token()}/${file.file_path}`)).pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap((response) => response.arrayBuffer),
          Effect.timeout("30 seconds"),
          untraced,
          Effect.mapError(
            (error) =>
              new TelegramUnreachable({ status: error._tag === "HttpClientError" ? error.response?.status : undefined })
          )
        )
        if (bytes.byteLength > maxBytes) {
          yield* new FileTooLarge()
        }
        return new Uint8Array(bytes)
      })

      return TelegramApi.of({ getMe, getUpdates, send, sendPhoto, edit, editOnce, answerCallback, typing, download })
    })
  )
