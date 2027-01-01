import { TelegramLinkRepository } from "@refood/db"
import type { Locale, SignedInMember } from "@refood/domain"
import { Context, Effect, Layer, Option } from "effect"
import { Chats } from "./Chat.ts"
import { conclude, logFailure, reply, replyText, whileTyping } from "./Delivery.ts"
import { Imports } from "./Import.ts"
import { Lanes } from "./Lanes.ts"
import { Linking } from "./Linking.ts"
import { messages, assistantFailure } from "./Messages.ts"
import { type Actor, CulinaryAssistant, HouseholdWrites } from "./Ports.ts"
import type { Command, Incoming } from "./Router.ts"
import { escapeHtml, splitMessage } from "./Text.ts"
import { TelegramApi } from "./telegram/TelegramApi.ts"

/** The language for someone the bot does not know yet, from their Telegram settings. */
export const guessLocale = (languageCode: Option.Option<string>): Locale =>
  Option.exists(languageCode, (code) => code.startsWith("uk")) ? "uk" : "en"

const actorOf = (member: SignedInMember): Option.Option<Actor> =>
  Option.map(member.householdId, (householdId) => ({ memberId: member.id, householdId }))

const callbackIdOf = (command: Command): Option.Option<string> =>
  command._tag === "Undo" || command._tag === "Apply" || command._tag === "Save"
    ? Option.some(command.callbackId)
    : Option.none()

/** Takes a routed update and queues it behind the earlier messages of its chat. */
export class Bot extends Context.Service<Bot, { readonly dispatch: (incoming: Incoming) => Effect.Effect<void> }>()(
  "@refood/bot/Bot"
) {
  static readonly layer = Layer.effect(
    Bot,
    Effect.gen(function* () {
      const api = yield* TelegramApi
      const links = yield* TelegramLinkRepository
      const lanes = yield* Lanes
      const linking = yield* Linking
      const imports = yield* Imports
      const chats = yield* Chats
      const culinary = yield* CulinaryAssistant
      const writes = yield* HouseholdWrites
      const withApi = Effect.provideService(TelegramApi, api)

      const answerCallback = (callbackId: string, text: string) =>
        api.answerCallback(callbackId, text).pipe(Effect.catch(logFailure("callback")))

      /**
       * A group question goes to the culinary assistant, which gets the words and nothing else: no
       * Member, no Household, no tools.
       */
      const askInGroup = (to: Incoming, locale: Locale, question: string) =>
        Effect.gen(function* () {
          const text = messages[locale]
          const status = yield* withApi(reply(to, escapeHtml(text.thinking)))
          const answer = yield* withApi(
            whileTyping(
              to,
              culinary
                .answer(question, locale)
                .pipe(
                  Effect.catchTag("AssistantUnavailable", (error) =>
                    Effect.succeed(assistantFailure(error.failure, locale))
                  )
                )
            )
          )
          const [first = text.emptyAnswer, ...rest] = splitMessage(answer)
          yield* withApi(conclude(to, status, escapeHtml(first), [], text.assistantUnavailable))
          for (const part of rest) {
            yield* withApi(replyText(to, part))
          }
        })

      const forLinked = (to: Incoming, member: SignedInMember) => {
        const { command } = to
        const locale = member.locale
        const text = messages[locale]
        const say = (sentence: string) => withApi(replyText(to, sentence))
        const withHousehold = <A>(run: (actor: Actor) => Effect.Effect<A>) =>
          Option.match(actorOf(member), {
            onNone: () =>
              Option.match(callbackIdOf(command), {
                onNone: () => say(text.needHousehold),
                onSome: (id) => answerCallback(id, text.needHousehold)
              }),
            onSome: (actor) => Effect.asVoid(run(actor))
          })

        switch (command._tag) {
          case "Start":
          case "Help":
            return say(text.help)
          case "Link":
            return say(text.alreadyLinked)
          case "Unlink":
            return links
              .unlinkAccount(to.sender.userId)
              .pipe(Effect.andThen(linking.forget(to.sender.userId)), Effect.andThen(say(text.unlinked)))
          case "Reset":
            return to.chat.kind === "group" ? say(text.reset) : withHousehold((actor) => chats.reset(to, actor, locale))
          case "MissingLink":
            return say(text.missingLink)
          case "MissingQuestion":
            return say(text.missingQuestion)
          case "Unsupported":
            return say(text.unsupported)
          case "ImportLink":
          case "ImportPhoto":
            return withHousehold((actor) => imports.run(to, actor, locale, command))
          case "Ask":
            return to.chat.kind === "group"
              ? askInGroup(to, locale, command.text)
              : withHousehold((actor) => chats.ask(to, actor, locale, command.text))
          case "Undo":
            return withHousehold((actor) =>
              writes
                .revert(actor, command.checkpointId)
                .pipe(Effect.flatMap((outcome) => answerCallback(command.callbackId, text.undone[outcome])))
            )
          case "Save":
            // Suggestions come from private chats only.
            return to.chat.kind === "group"
              ? answerCallback(command.callbackId, text.expiredAction)
              : withHousehold((actor) =>
                  writes.saveSuggestion(actor, command.cardId).pipe(
                    Effect.flatMap((outcome) =>
                      outcome._tag === "Gone"
                        ? answerCallback(command.callbackId, text.expiredAction)
                        : answerCallback(command.callbackId, text.saved).pipe(
                            Effect.andThen(
                              withApi(
                                reply(
                                  to,
                                  escapeHtml(text.saved),
                                  Option.match(outcome.checkpointId, {
                                    onNone: () => [],
                                    onSome: (id) => [{ text: text.undo, data: `u:${id}` }]
                                  })
                                )
                              )
                            )
                          )
                    )
                  )
                )
          case "Apply":
            // Proposals come from private chats only.
            return to.chat.kind === "group"
              ? answerCallback(command.callbackId, text.expiredAction)
              : withHousehold((actor) =>
                  answerCallback(command.callbackId, "").pipe(
                    Effect.andThen(chats.apply(to, actor, locale, command.actionId)),
                    Effect.flatMap((known) => (known ? Effect.void : say(text.expiredAction)))
                  )
                )
        }
      }

      const handle = (to: Incoming) =>
        Effect.gen(function* () {
          const member = yield* links.memberFor(to.sender.userId)
          if (Option.isSome(member)) {
            yield* forLinked(to, member.value)
            return
          }
          // An unlinked sender gets the linking reply and nothing else.
          const locale = guessLocale(to.languageCode)
          const callback = callbackIdOf(to.command)
          if (Option.isSome(callback)) {
            yield* answerCallback(callback.value, messages[locale].expiredAction)
          }
          yield* linking.prompt(to, locale)
        })

      /** A failure of refood's own, such as its database, still gets an answer. */
      const answered = (to: Incoming) =>
        handle(to).pipe(
          Effect.catchDefect(() =>
            // Of a defect only the fact is logged, since it can quote a message.
            Effect.logError("An update could not be handled").pipe(
              Effect.andThen(linking.apologize(to, guessLocale(to.languageCode)))
            )
          )
        )

      const dispatch = (to: Incoming) =>
        Effect.gen(function* () {
          const topic = Option.getOrElse(to.threadId, () => 0)
          const chat = `${to.chat.id.toString()}:${topic.toString()}`
          const owner = to.sender.userId
          // Buttons have their own lane, so Undo does not wait behind a long import.
          const lane = Option.isSome(callbackIdOf(to.command)) ? `${chat}:buttons` : chat
          if (to.command._tag === "Reset" || to.command._tag === "Unlink") {
            yield* lanes.cancel(chat, owner)
          }
          const queued = yield* lanes.submit(lane, owner, answered(to))
          if (!queued) {
            yield* withApi(replyText(to, messages[guessLocale(to.languageCode)].busy))
          }
        })

      return Bot.of({ dispatch })
    })
  )
}
