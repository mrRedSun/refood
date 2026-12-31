import { Schema } from "effect"

// The parts of Telegram's Bot API objects the bot reads. Anything else in an update is ignored.

const User = Schema.Struct({
  id: Schema.Int,
  is_bot: Schema.Boolean,
  first_name: Schema.String,
  last_name: Schema.optionalKey(Schema.String),
  username: Schema.optionalKey(Schema.String),
  language_code: Schema.optionalKey(Schema.String)
})

const Chat = Schema.Struct({ id: Schema.Int, type: Schema.Literals(["private", "group", "supergroup", "channel"]) })

const PhotoSize = Schema.Struct({
  file_id: Schema.String,
  width: Schema.Int,
  height: Schema.Int,
  file_size: Schema.optionalKey(Schema.Int)
})

const Message = Schema.Struct({
  message_id: Schema.Int,
  chat: Chat,
  from: Schema.optionalKey(User),
  message_thread_id: Schema.optionalKey(Schema.Int),
  is_topic_message: Schema.optionalKey(Schema.Boolean),
  text: Schema.optionalKey(Schema.String),
  caption: Schema.optionalKey(Schema.String),
  photo: Schema.optionalKey(Schema.Array(PhotoSize)),
  reply_to_message: Schema.optionalKey(Schema.Struct({ from: Schema.optionalKey(Schema.Struct({ id: Schema.Int })) }))
})
export type Message = typeof Message.Type

const CallbackQuery = Schema.Struct({
  id: Schema.String,
  from: User,
  data: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Message)
})

export const Update = Schema.Struct({
  update_id: Schema.Int,
  message: Schema.optionalKey(Message),
  callback_query: Schema.optionalKey(CallbackQuery)
})
export type Update = typeof Update.Type

/** Read first, so an update of an unknown shape is still acknowledged and never stalls polling. */
export const UpdateId = Schema.Struct({ update_id: Schema.Int })
