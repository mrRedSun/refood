import { TelegramLinkRepository } from "@refood/db"
import {
  AgentCheckpointId,
  type AgentEvent,
  HouseholdId,
  ImportStage,
  MemberId,
  Servings,
  type SignedInMember,
  type TelegramAccount,
  TelegramLinkNotFound,
  TelegramUserId,
  KnownFoods,
  referenceFoods
} from "@refood/domain"
import { ImportJob, type ImportUpdate } from "@refood/importer"
import { Duration, Effect, FileSystem, Layer, Option, Schema, Stream } from "effect"
import { Bot } from "../../src/Bot.ts"
import { Chats } from "../../src/Chat.ts"
import { Imports } from "../../src/Import.ts"
import { Lanes } from "../../src/Lanes.ts"
import { Linking } from "../../src/Linking.ts"
import {
  CardPhotos,
  ChatAgent,
  CulinaryAssistant,
  HouseholdWrites,
  type SaveOutcome,
  type UndoOutcome
} from "../../src/Ports.ts"
import { route } from "../../src/Router.ts"
import { type Button, type MessageRef, TelegramApi, TelegramRejected } from "../../src/telegram/TelegramApi.ts"
import { Update } from "../../src/telegram/Update.ts"
import { bot } from "./updates.ts"

export const checkpoint = AgentCheckpointId.make("3f1c6a3e-8a6e-4d4b-9a57-0f6c1b7a2d10")

export const memberOf = (name: string, household = true): SignedInMember => ({
  id: MemberId.make(crypto.randomUUID()),
  displayName: name,
  locale: "en",
  householdId: household ? Option.some(HouseholdId.make(crypto.randomUUID())) : Option.none()
})

export interface Posted {
  readonly kind: "send" | "edit" | "callback" | "photo"
  readonly chatId: number
  /** The thread the message is in: for an edit, the one of the message it changes. */
  readonly threadId: number | undefined
  readonly text: string
  readonly buttons: readonly Button[]
}

export const completed: ImportUpdate = {
  _tag: "Completed",
  draft: {
    title: "Test soup",
    locale: "en",
    servings: Option.some(Servings.make(2)),
    ingredients: [],
    steps: [{ text: "Boil.", timerSeconds: Option.none() }],
    sourceUrl: Option.none(),
    grounding: []
  }
}

const videoRun: readonly ImportUpdate[] = [
  { _tag: "Progress", stage: ImportStage.cases.Validating.make({}) },
  { _tag: "Progress", stage: ImportStage.cases.Downloading.make({}) },
  { _tag: "Progress", stage: ImportStage.cases.Extracting.make({}) },
  completed
]

const refusesNoEdit: (text: string) => boolean = () => false
const oneStepTurn: (message: string) => Stream.Stream<AgentEvent> = () => Stream.make({ _tag: "Done" })

/** Everything around the bot, in memory, with what it did open to the test. */
export const makeWorld = () => ({
  posted: new Array<Posted>(),
  members: new Map<number, SignedInMember>(),
  /** Each "typing…" shown: the thread, or undefined for none. */
  typing: new Array<number | undefined>(),
  /** The conversation each turn ran in. */
  conversations: new Array<string>(),
  /** What Telegram answers a send that carries link buttons with. */
  refuseLinks: false,
  /** Whether looking up who is linked fails, as when the database is down. */
  linksDown: false,
  issued: new Array<TelegramAccount>(),
  turns: new Array<string>(),
  questions: new Array<string>(),
  saved: new Array<string>(),
  /** Each suggestion card saved, as member:card. */
  savedCards: new Array<string>(),
  reverted: new Array<string>(),
  /** Which edits Telegram refuses. */
  failEdit: refusesNoEdit,
  importRun: (): Stream.Stream<ImportUpdate> => Stream.fromIterable(videoRun),
  turn: oneStepTurn
})
export type World = ReturnType<typeof makeWorld>

/** A Bot API that keeps what was sent, edited and shown. */
export const fakeTelegram = (world: World) => {
  let messageId = 100
  const threads = new Map<number, number | undefined>()
  const post = (entry: Posted) =>
    Effect.sync(() => {
      world.posted.push(entry)
    })
  const edit = (ref: MessageRef, text: string, buttons: readonly Button[] = []) =>
    world.failEdit(text)
      ? Effect.fail(new TelegramRejected({ code: 400, reason: "other" }))
      : post({ kind: "edit", chatId: ref.chatId, threadId: threads.get(ref.messageId), text, buttons })

  return Layer.succeed(TelegramApi, {
    getMe: Effect.succeed(bot),
    getUpdates: () => Effect.never,
    send: (out) =>
      Effect.suspend(() => {
        if (world.refuseLinks && (out.buttons ?? []).some((button) => "url" in button)) {
          return Effect.fail(new TelegramRejected({ code: 400, reason: "other" }))
        }
        messageId += 1
        const threadId = Option.getOrUndefined(out.threadId)
        threads.set(messageId, threadId)
        const entry: Posted = {
          kind: "send",
          chatId: out.chatId,
          threadId,
          text: out.html,
          buttons: out.buttons ?? []
        }
        return Effect.as(post(entry), { chatId: out.chatId, messageId })
      }),
    sendPhoto: (picture) =>
      post({
        kind: "photo",
        chatId: picture.chatId,
        threadId: Option.getOrUndefined(picture.threadId),
        text: picture.caption,
        buttons: []
      }),
    edit,
    editOnce: (ref, html) => edit(ref, html),
    answerCallback: (_id, text) => post({ kind: "callback", chatId: 0, threadId: undefined, text, buttons: [] }),
    typing: (_chatId, threadId) => Effect.sync(() => void world.typing.push(Option.getOrUndefined(threadId))),
    download: () => Effect.succeed(new Uint8Array([0xff, 0xd8, 0xff]))
  })
}

const fakes = (world: World) =>
  Layer.mergeAll(
    fakeTelegram(world),
    Layer.succeed(TelegramLinkRepository, {
      issue: (account) =>
        Effect.sync(() => {
          world.issued.push(account)
          return `token-for-${account.userId.toString()}`
        }),
      preview: () => Effect.succeedNone,
      confirm: () => Effect.fail(new TelegramLinkNotFound()),
      memberFor: (userId: TelegramUserId) =>
        Effect.suspend(() =>
          world.linksDown
            ? Effect.die(new Error("The database is down"))
            : Effect.succeed(Option.fromNullishOr(world.members.get(userId)))
        ),
      list: () => Effect.succeed([]),
      unlinkAccount: (userId: TelegramUserId) => Effect.sync(() => world.members.delete(userId)),
      unlink: () => Effect.void
    }),
    Layer.succeed(ImportJob, { run: () => world.importRun() }),
    Layer.succeed(ChatAgent, {
      run: (turn) => {
        world.turns.push(turn.message)
        world.conversations.push(turn.conversation)
        return world.turn(turn.message)
      },
      apply: () => Stream.make({ _tag: "Done" }),
      reset: () => Effect.void
    }),
    Layer.succeed(CulinaryAssistant, {
      answer: (question) =>
        Effect.sync(() => {
          world.questions.push(question)
          return "Salt early."
        })
    }),
    Layer.succeed(HouseholdWrites, {
      saveRecipe: (actor, content) =>
        Effect.sync(() => {
          world.saved.push(`${actor.memberId}:${content.title}`)
          return checkpoint
        }),
      saveSuggestion: (actor, cardId) =>
        Effect.sync((): SaveOutcome => {
          world.savedCards.push(`${actor.memberId}:${cardId}`)
          return { _tag: "Saved", checkpointId: Option.some(checkpoint) }
        }),
      revert: (actor, id) =>
        Effect.sync((): UndoOutcome => {
          world.reverted.push(`${actor.memberId}:${id}`)
          return "undone"
        })
    }),
    Layer.succeed(CardPhotos, { read: () => Effect.succeed(Option.some(new Uint8Array([1, 2, 3]))) }),
    Layer.succeed(KnownFoods, { forLines: () => Effect.succeed(referenceFoods) }),
    FileSystem.layerNoop({})
  )

/** The bot's own services over the fakes. `deliver` routes an update as the poller does. */
export const BotUnderTest = (world: World) =>
  Bot.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Lanes.layer,
        Linking.layerWith({
          publicUrl: "https://refood.test",
          botUsername: Effect.succeed(bot.username),
          checkEvery: Duration.seconds(3)
        }),
        Imports.layer,
        Chats.layer
      )
    ),
    Layer.provide(fakes(world))
  )

export const deliver = (raw: unknown) =>
  Effect.gen(function* () {
    const bots = yield* Bot
    // Through JSON, as an update arrives, so an absent field is absent.
    const update = yield* Schema.decodeUnknownEffect(Update)(JSON.parse(JSON.stringify(raw)))
    const incoming = route(update, bot)
    if (Option.isSome(incoming)) {
      yield* bots.dispatch(incoming.value)
    }
    // Lets the chat's fiber run as far as it can.
    for (let turn = 0; turn < 200; turn++) {
      yield* Effect.yieldNow
    }
  })
