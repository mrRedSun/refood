import { checkUrl, canonicalUrl, findVideoSource } from "@refood/importer"
import { AgentCheckpointId, ChatCardId, type TelegramAccount, TelegramUserId } from "@refood/domain"
import { DateTime, Duration, Option, Schema } from "effect"
import type { Message, Update } from "./telegram/Update.ts"

export interface BotIdentity {
  readonly id: number
  readonly username: string
}

/** What one update asks the bot to do. */
export const Command = Schema.TaggedUnion({
  Start: {},
  Help: {},
  Link: {},
  Unlink: {},
  Reset: {},
  ImportLink: { source: Schema.Literals(["Video", "Page"]), url: Schema.String },
  ImportPhoto: { fileId: Schema.String },
  Ask: { text: Schema.String },
  MissingLink: {},
  MissingQuestion: {},
  /** A private message with nothing the bot reads, such as a voice note or a sticker. */
  Unsupported: {},
  Undo: { callbackId: Schema.String, checkpointId: AgentCheckpointId },
  Apply: { callbackId: Schema.String, actionId: Schema.String },
  Save: { callbackId: Schema.String, cardId: ChatCardId }
})
export type Command = typeof Command.Type

export interface Incoming {
  readonly sender: TelegramAccount
  readonly languageCode: Option.Option<string>
  readonly chat: { readonly id: number; readonly kind: "private" | "group" }
  /**
   * The thread or forum topic the message was sent in, which replies stay in and which keeps its
   * own conversation. In a private chat these are the threads of Telegram's threads mode.
   */
  readonly threadId: Option.Option<number>
  readonly command: Command
}

type User = NonNullable<Message["from"]>

const isCheckpointId = Schema.is(AgentCheckpointId)
const isCardId = Schema.is(ChatCardId)

const accountOf = (user: User): TelegramAccount => ({
  userId: TelegramUserId.make(user.id),
  username: Option.fromNullishOr(user.username),
  displayName: [user.first_name, user.last_name ?? ""].join(" ").trim() || user.id.toString()
})

// In a private chat a thread id always names a thread. In a group it also marks a chain of replies,
// which is no topic.
const threadOf = (message: Message): Option.Option<number> =>
  message.chat.type === "private" || message.is_topic_message === true
    ? Option.fromNullishOr(message.message_thread_id)
    : Option.none()

const incoming = (user: User, message: Message, command: Command): Option.Option<Incoming> => {
  if (user.is_bot || user.id <= 0 || message.chat.type === "channel") {
    return Option.none()
  }
  return Option.some({
    sender: accountOf(user),
    languageCode: Option.fromNullishOr(user.language_code),
    chat: { id: message.chat.id, kind: message.chat.type === "private" ? "private" : "group" },
    threadId: threadOf(message),
    command
  })
}

/** `/name@target rest`: the command in lower case, who it is addressed to, and what follows. */
const parseSlash = (text: string) =>
  Option.map(
    Option.fromNullishOr(/^\/([A-Za-z0-9_]+)(?:@([A-Za-z0-9_]+))?(?:\s+|$)([\s\S]*)$/u.exec(text)),
    (match) => ({
      name: (match[1] ?? "").toLowerCase(),
      target: Option.fromNullishOr(match[2]),
      rest: (match[3] ?? "").trim()
    })
  )

const mentionOf = (username: string) => new RegExp(`(?<![A-Za-z0-9_])@${username}(?![A-Za-z0-9_])`, "giu")

const videoIn = (text: string): Option.Option<Command> =>
  Option.map(findVideoSource(text), (source) =>
    Command.cases.ImportLink.make({ source: "Video", url: canonicalUrl(source) })
  )

/** `/recipe` takes a video link or any web page the importer may fetch. */
const recipeCommand = (argument: string): Command =>
  Option.getOrElse(videoIn(argument), () => {
    const url = argument.split(/\s+/u)[0] ?? ""
    return url !== "" && checkUrl(url)._tag !== "Refused"
      ? Command.cases.ImportLink.make({ source: "Page", url })
      : Command.cases.MissingLink.make({})
  })

const question = (text: string): Command =>
  text === ""
    ? Command.cases.MissingQuestion.make({})
    : Option.getOrElse(videoIn(text), () => Command.cases.Ask.make({ text }))

/** The largest rendition of a photo. */
const photoOf = (message: Message): Option.Option<Command> =>
  Option.map(
    Option.fromNullishOr([...(message.photo ?? [])].sort((a, b) => b.width * b.height - a.width * a.height)[0]),
    (size) => Command.cases.ImportPhoto.make({ fileId: size.file_id })
  )

const isServiceMessage = (message: Message): boolean =>
  [
    message.forum_topic_created,
    message.forum_topic_edited,
    message.forum_topic_closed,
    message.forum_topic_reopened,
    message.pinned_message,
    message.write_access_allowed,
    message.message_auto_delete_timer_changed,
    message.chat_background_set
  ].some((field) => field !== undefined)

const commandOf = (message: Message, bot: BotIdentity): Option.Option<Command> => {
  if (isServiceMessage(message)) {
    return Option.none()
  }
  const text = (message.text ?? message.caption ?? "").trim()
  const photo = photoOf(message)
  const inGroup = message.chat.type !== "private"
  const slash = parseSlash(text)
  if (Option.isSome(slash)) {
    const { name, rest, target } = slash.value
    if (Option.isSome(target) && target.value.toLowerCase() !== bot.username.toLowerCase()) {
      return Option.none()
    }
    switch (name) {
      case "start":
        return Option.some(Command.cases.Start.make({}))
      case "help":
        return Option.some(Command.cases.Help.make({}))
      case "link":
        return Option.some(Command.cases.Link.make({}))
      case "unlink":
        return Option.some(Command.cases.Unlink.make({}))
      case "reset":
        return Option.some(Command.cases.Reset.make({}))
      case "recipe":
        return Option.orElse(photo, () => Option.some(recipeCommand(rest)))
      case "ask":
        return Option.orElse(photo, () => Option.some(question(rest)))
      // Telegram commands are open: anything else is help in a private chat and nothing in a group.
      default:
        return inGroup ? Option.none() : Option.some(Command.cases.Help.make({}))
    }
  }
  const mentioned = mentionOf(bot.username).test(text)
  if (inGroup && !mentioned && message.reply_to_message?.from?.id !== bot.id) {
    return Option.none()
  }
  const words = text.replace(mentionOf(bot.username), "").trim()
  if (Option.isSome(photo)) {
    return photo
  }
  if (text === "") {
    return inGroup ? Option.none() : Option.some(Command.cases.Unsupported.make({}))
  }
  return Option.some(question(words))
}

const callbackCommand = (callbackId: string, data: string): Option.Option<Command> => {
  const [kind, value = ""] = data.split(":")
  if (kind === "u" && isCheckpointId(value)) {
    return Option.some(Command.cases.Undo.make({ callbackId, checkpointId: value }))
  }
  if (kind === "s" && isCardId(value)) {
    return Option.some(Command.cases.Save.make({ callbackId, cardId: value }))
  }
  return kind === "a" && value !== ""
    ? Option.some(Command.cases.Apply.make({ callbackId, actionId: value }))
    : Option.none()
}

/** Telegram keeps an update for a day, and a message older than that is past answering. */
export const maxMessageAge = Duration.hours(24)

/** Whether an update is too old to answer. A button tap carries no time of its own, so never. */
export const isStale = (update: Update, now: DateTime.Utc): boolean =>
  update.message !== undefined &&
  Duration.isGreaterThan(Duration.millis(DateTime.toEpochMillis(now) - update.message.date * 1000), maxMessageAge)

/** The pure command router: an update, and what it asks for, or nothing for one the bot ignores. */
export const route = (update: Update, bot: BotIdentity): Option.Option<Incoming> => {
  const callback = update.callback_query
  if (callback !== undefined) {
    const message = callback.message
    return message === undefined
      ? Option.none()
      : Option.flatMap(callbackCommand(callback.id, callback.data ?? ""), (command) =>
          incoming(callback.from, message, command)
        )
  }
  const message = update.message
  if (message?.from === undefined) {
    return Option.none()
  }
  const user = message.from
  return Option.flatMap(commandOf(message, bot), (command) => incoming(user, message, command))
}
