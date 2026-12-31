// Updates in the shape Telegram sends them, with invented people.

export const bot = { id: 900, username: "refood_app_bot" }

export const olena = { id: 111, is_bot: false, first_name: "Olena", username: "olena_test", language_code: "en" }
export const petro = { id: 222, is_bot: false, first_name: "Petro", language_code: "uk" }

export const privateChat = (user: { readonly id: number }) => ({ id: user.id, type: "private" }) as const
export const groupChat = { id: -100500, type: "supergroup" } as const

let next = 0

export const message = (
  from: typeof olena | typeof petro,
  text: string,
  extra: Readonly<Record<string, unknown>> = {}
) => {
  next += 1
  return { update_id: next, message: { message_id: next, date: 0, from, chat: privateChat(from), text, ...extra } }
}

export const inGroup = (
  from: typeof olena | typeof petro,
  text: string,
  extra: Readonly<Record<string, unknown>> = {}
) => message(from, text, { chat: groupChat, ...extra })

/** What Telegram adds to a message sent in a thread of a private chat with threads mode on. */
export const inThread = (threadId: number) => ({ message_thread_id: threadId, is_topic_message: true })

export const tap = (
  from: typeof olena | typeof petro,
  data: string,
  chat: object = privateChat(from),
  extra: Readonly<Record<string, unknown>> = {}
) => {
  next += 1
  return {
    update_id: next,
    callback_query: { id: `cb-${next.toString()}`, from, data, message: { message_id: 1, date: 0, chat, ...extra } }
  }
}
