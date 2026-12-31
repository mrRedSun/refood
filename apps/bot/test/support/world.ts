import { TelegramLinkRepository } from "@refood/db"
import {
  AgentCheckpointId,
  HouseholdId,
  ImportStage,
  MemberId,
  Servings,
  type SignedInMember,
  type TelegramAccount,
  TelegramLinkNotFound,
  TelegramUserId
} from "@refood/domain"
import { ImportJob, type ImportUpdate } from "@refood/importer"
import { Duration, Effect, FileSystem, Layer, Option, Schema, Stream } from "effect"
import { Bot } from "../../src/Bot.ts"
import { Chats } from "../../src/Chat.ts"
import { Imports } from "../../src/Import.ts"
import { Lanes } from "../../src/Lanes.ts"
import { Linking } from "../../src/Linking.ts"
import { type AgentEvent, ChatAgent, CulinaryAssistant, HouseholdWrites, type UndoOutcome } from "../../src/Ports.ts"
import { route } from "../../src/Router.ts"
import { type Button, TelegramApi, TelegramRejected } from "../../src/telegram/TelegramApi.ts"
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
  readonly kind: "send" | "edit" | "callback"
  readonly chatId: number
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
  issued: new Array<TelegramAccount>(),
  turns: new Array<string>(),
  questions: new Array<string>(),
  saved: new Array<string>(),
  reverted: new Array<string>(),
  /** Which edits Telegram refuses. */
  failEdit: refusesNoEdit,
  importRun: (): Stream.Stream<ImportUpdate> => Stream.fromIterable(videoRun),
  turn: oneStepTurn
})
export type World = ReturnType<typeof makeWorld>

const fakes = (world: World) => {
  let messageId = 100
  const post = (entry: Posted) =>
    Effect.sync(() => {
      world.posted.push(entry)
    })
  const edit = (chatId: number, text: string, buttons: readonly Button[] = []) =>
    world.failEdit(text)
      ? Effect.fail(new TelegramRejected({ code: 400, reason: "other" }))
      : post({ kind: "edit", chatId, text, buttons })

  return Layer.mergeAll(
    Layer.succeed(TelegramApi, {
      getMe: Effect.succeed(bot),
      getUpdates: () => Effect.never,
      send: (out) =>
        Effect.suspend(() => {
          messageId += 1
          return Effect.as(post({ kind: "send", chatId: out.chatId, text: out.html, buttons: out.buttons ?? [] }), {
            chatId: out.chatId,
            messageId
          })
        }),
      edit: (ref, html, buttons) => edit(ref.chatId, html, buttons),
      editOnce: (ref, html) => edit(ref.chatId, html),
      answerCallback: (_id, text) => post({ kind: "callback", chatId: 0, text, buttons: [] }),
      download: () => Effect.succeed(new Uint8Array([0xff, 0xd8, 0xff]))
    }),
    Layer.succeed(TelegramLinkRepository, {
      issue: (account) =>
        Effect.sync(() => {
          world.issued.push(account)
          return `token-for-${account.userId.toString()}`
        }),
      preview: () => Effect.succeedNone,
      confirm: () => Effect.fail(new TelegramLinkNotFound()),
      memberFor: (userId: TelegramUserId) => Effect.sync(() => Option.fromNullishOr(world.members.get(userId))),
      list: () => Effect.succeed([]),
      unlinkAccount: (userId: TelegramUserId) => Effect.sync(() => world.members.delete(userId)),
      unlink: () => Effect.void
    }),
    Layer.succeed(ImportJob, { run: () => world.importRun() }),
    Layer.succeed(ChatAgent, {
      run: (turn) => {
        world.turns.push(turn.message)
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
      revert: (actor, id) =>
        Effect.sync((): UndoOutcome => {
          world.reverted.push(`${actor.memberId}:${id}`)
          return "undone"
        })
    }),
    FileSystem.layerNoop({})
  )
}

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
    const update = yield* Schema.decodeUnknownEffect(Update)(raw)
    const incoming = route(update, bot)
    if (Option.isSome(incoming)) {
      yield* bots.dispatch(incoming.value)
    }
    // Lets the chat's fiber run as far as it can.
    for (let turn = 0; turn < 200; turn++) {
      yield* Effect.yieldNow
    }
  })
