import { defaultTurnLimits } from "@refood/agent"
import {
  AgentEvent,
  type AgentFailure,
  type ChatCard,
  clipText,
  drawnCards,
  type Locale,
  type ProposedAction,
  type ChatCardId,
  type RecipeId,
  KnownFoods
} from "@refood/domain"
import { Context, Deferred, Duration, Effect, Layer, Option, Stream } from "effect"
import { cardText, offerOf, photoCaption, renderRecipeMessages, searchesText } from "./Card.ts"
import { conclude, logFailure, reply, replyText, whileTyping } from "./Delivery.ts"
import { messages, assistantFailure } from "./Messages.ts"
import { type Actor, CardPhotos, ChatAgent } from "./Ports.ts"
import type { Incoming } from "./Router.ts"
import { escapeHtml, splitMessage, telegramLimit } from "./Text.ts"
import { type Button, type MessageRef, TelegramApi } from "./telegram/TelegramApi.ts"

const maxProposals = 200
const maxAnswer = 20_000

/** How often the status message catches up with the answer as it is written. */
export const streamEvery = "1500 millis"

interface Turn {
  readonly answer: string
  /** Said in the status message until the answer starts. */
  readonly progress: string
  /** In the order first shown; a card shown again under its id replaces itself. */
  readonly cards: readonly ChatCard[]
  readonly buttons: readonly Button[]
  /** What the proposed changes would do, for the reply's text. */
  readonly offers: readonly string[]
  readonly failure: Option.Option<AgentFailure>
}

const shown = (cards: readonly ChatCard[], next: ChatCard): readonly ChatCard[] =>
  cards.some((card) => card.id === next.id)
    ? cards.map((card) => (card.id === next.id ? keptSaved(card, next) : card))
    : [...cards, next]

/** A later copy of a suggestion, such as the one bringing its photo, knows nothing of a save. */
const keptSaved = (old: ChatCard, next: ChatCard): ChatCard =>
  old.card._tag === "Suggestion" && next.card._tag === "Suggestion" && Option.isNone(next.card.savedAs)
    ? { id: next.id, card: { ...next.card, savedAs: old.card.savedAs } }
    : next

/** Marks a suggestion's card saved, so it is sent without a Save button. */
const saved = (cards: readonly ChatCard[], cardId: ChatCardId, recipeId: RecipeId): readonly ChatCard[] =>
  cards.map((shownCard) =>
    shownCard.id === cardId && shownCard.card._tag === "Suggestion"
      ? { id: cardId, card: { ...shownCard.card, savedAs: Option.some(recipeId) } }
      : shownCard
  )

const silent: Turn = { answer: "", progress: "", cards: [], buttons: [], offers: [], failure: Option.none() }

/** Longer than the agent's own limit on a turn, which ends it with words of its own. */
const turnPatience = Duration.sum(defaultTurnLimits.turnTimeout, Duration.minutes(1))

/** A private chat with the agent: the same one the web app talks to, with Undo. */
export class Chats extends Context.Service<
  Chats,
  {
    readonly ask: (to: Incoming, actor: Actor, locale: Locale, message: string) => Effect.Effect<void>
    /** Applies a change the Member tapped. False when the button is no longer known. */
    readonly apply: (to: Incoming, actor: Actor, locale: Locale, actionId: string) => Effect.Effect<boolean>
    readonly reset: (to: Incoming, actor: Actor, locale: Locale) => Effect.Effect<void>
  }
>()("@refood/bot/Chats") {
  static readonly layer = Layer.effect(
    Chats,
    Effect.gen(function* () {
      const agent = yield* ChatAgent
      const photos = yield* CardPhotos
      const api = yield* TelegramApi
      const foods = yield* KnownFoods
      const withApi = Effect.provideService(TelegramApi, api)
      // Proposed changes waiting for a tap. Bounded and in memory: a restart forgets them.
      const proposals = new Map<
        string,
        {
          readonly memberId: string
          readonly action: ProposedAction
          readonly cardId: Option.Option<ChatCardId>
        }
      >()
      let proposed = 0

      const remember = (actor: Actor, action: ProposedAction, cardId: Option.Option<ChatCardId>) => {
        proposed += 1
        const id = proposed.toString(36)
        proposals.set(id, { memberId: actor.memberId, action, cardId })
        for (const old of [...proposals.keys()].slice(0, Math.max(0, proposals.size - maxProposals))) {
          proposals.delete(old)
        }
        return id
      }

      /** Each thread of a chat is a conversation of its own. */
      const conversationOf = (to: Incoming) =>
        `telegram:${to.chat.id.toString()}:${Option.getOrElse(to.threadId, () => 0).toString()}`

      const heed = (turn: Turn, event: AgentEvent, actor: Actor, locale: Locale): Turn => {
        const text = messages[locale]
        return AgentEvent.match(event, {
          TextDelta: ({ text: delta }): Turn => ({
            ...turn,
            answer: clipText(turn.answer + delta, maxAnswer, { measure: "utf16", ellipsis: "…" })
          }),
          ToolStarted: () => turn,
          ToolFinished: () => turn,
          Progress: ({ done, total }): Turn => ({ ...turn, progress: text.progress(done, total) }),
          // Telegram holds no place for a card still being written.
          Writing: () => turn,
          SuggestionSaved: ({ cardId, recipeId }): Turn => ({ ...turn, cards: saved(turn.cards, cardId, recipeId) }),
          Card: ({ card, id }): Turn => ({ ...turn, cards: shown(turn.cards, { id, card }) }),
          Proposal: ({ action, cardId, cart }): Turn => {
            const offer = offerOf(action, turn.cards, locale, cart)
            const offers = offer._tag === "Button" ? turn.offers : [...turn.offers, offer.text]
            if (offer._tag === "Unnamed") return { ...turn, offers }
            const data = `a:${remember(actor, action, Option.fromUndefinedOr(cardId))}`
            return { ...turn, offers, buttons: [...turn.buttons, { text: text.apply(action.tool), data }] }
          },
          Checkpoint: ({ checkpointId }): Turn => ({
            ...turn,
            buttons: [...turn.buttons, { text: text.undo, data: `u:${checkpointId}` }]
          }),
          Done: () => turn,
          // Only the web app can stop a turn.
          Stopped: () => turn,
          Failed: ({ reason }): Turn => ({ ...turn, failure: Option.some(reason) })
        })
      }

      /**
       * Edits the status message to what has been said so far, until `finished`. An edit under way
       * is left to end, so none can land after the final answer.
       */
      const stream = (status: MessageRef, answer: () => string, finished: Deferred.Deferred<true>) =>
        Effect.gen(function* () {
          let shown = ""
          while (Option.isNone(yield* Deferred.await(finished).pipe(Effect.timeoutOption(streamEvery)))) {
            const said = answer()
            if (said !== shown && said.trim() !== "") {
              shown = said
              const preview = clipText(said, telegramLimit, { measure: "utf16", ellipsis: "…" })
              yield* api.editOnce(status, escapeHtml(preview)).pipe(Effect.catch(logFailure("stream")))
            }
          }
        })

      /** Sends a Recipe's card: its photo, then the whole Recipe, with Save under a suggestion. */
      const sendRecipe = (to: Incoming, actor: Actor, locale: Locale, { card, id }: ChatCard) =>
        Effect.gen(function* () {
          if (card._tag !== "Recipe" && card._tag !== "Suggestion") {
            return
          }
          if (Option.isSome(card.photo)) {
            const photo = card.photo.value
            const bytes = yield* photos.read(actor, photo.mediaId)
            if (Option.isSome(bytes)) {
              yield* api
                .sendPhoto({
                  chatId: to.chat.id,
                  threadId: to.threadId,
                  bytes: bytes.value,
                  caption: photoCaption(card.content.title, photo, locale)
                })
                .pipe(Effect.catch(logFailure("photo")))
            }
          }
          const buttons =
            card._tag === "Suggestion" && Option.isNone(card.savedAs)
              ? [{ text: messages[locale].save, data: `s:${id}` }]
              : []
          // Telegram stays as it is in v1, so it counts without the Household's corrections.
          const known = yield* foods.forLines(card.content.ingredients, Option.none())
          const parts = renderRecipeMessages(card.content, locale, known)
          for (const [index, part] of parts.entries()) {
            yield* withApi(reply(to, part, index === parts.length - 1 ? buttons : []))
          }
        })

      /** Shows a status line that fills with the answer, and puts the whole answer in its place. */
      const deliver = (to: Incoming, actor: Actor, locale: Locale, events: Stream.Stream<AgentEvent>) =>
        Effect.gen(function* () {
          const text = messages[locale]
          const status = yield* withApi(reply(to, escapeHtml(text.thinking)))
          const heard = { turn: silent }
          const finished = yield* Deferred.make<true>()
          const listen = events.pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                heard.turn = heed(heard.turn, event, actor, locale)
              })
            ),
            Effect.timeoutOption(turnPatience),
            Effect.map((ended) =>
              Option.isSome(ended) ? heard.turn : { ...silent, failure: Option.some<AgentFailure>("timedOut") }
            ),
            Effect.ensuring(Deferred.succeed(finished, true))
          )
          const show = Option.match(status, {
            onNone: () => Effect.void,
            onSome: (ref) => stream(ref, () => heard.turn.answer || heard.turn.progress, finished)
          })
          const [turn] = yield* withApi(whileTyping(to, Effect.all([listen, show], { concurrency: 2 }))).pipe(
            Effect.onInterrupt(() =>
              withApi(conclude(to, status, escapeHtml(text.cancelled), [], text.cancelled)).pipe(
                Effect.timeout("3 seconds"),
                Effect.ignore
              )
            )
          )
          const body = [
            turn.answer,
            ...drawnCards(turn.cards).flatMap((drawn) => {
              if (drawn._tag === "Searches") return [searchesText(drawn.searches, locale)]
              return drawn.card._tag === "Recipe" ||
                drawn.card._tag === "Suggestion" ||
                drawn.card._tag === "PantryPhoto"
                ? []
                : [cardText(drawn.card, locale)]
            }),
            ...turn.offers,
            Option.match(turn.failure, { onNone: () => "", onSome: (reason) => text.agentFailed[reason] })
          ]
            .filter((section) => section !== "")
            .join("\n\n")
          const parts = splitMessage(body === "" ? text.emptyAnswer : body).map(escapeHtml)
          const [first = escapeHtml(text.emptyAnswer), ...rest] = parts
          yield* withApi(conclude(to, status, first, rest.length === 0 ? turn.buttons : [], text.assistantUnavailable))
          for (const [index, part] of rest.entries()) {
            yield* withApi(reply(to, part, index === rest.length - 1 ? turn.buttons : []))
          }
          for (const card of turn.cards) {
            yield* sendRecipe(to, actor, locale, card)
          }
        })

      const ask = (to: Incoming, actor: Actor, locale: Locale, message: string) =>
        deliver(to, actor, locale, agent.run({ actor, conversation: conversationOf(to), message, locale }))

      const apply = (to: Incoming, actor: Actor, locale: Locale, actionId: string) =>
        Effect.suspend(() => {
          const proposal = proposals.get(actionId)
          if (proposal?.memberId !== actor.memberId) {
            return Effect.succeed(false)
          }
          // Removed first, so a double tap applies it once.
          proposals.delete(actionId)
          return Effect.as(deliver(to, actor, locale, agent.apply(actor, proposal.action, proposal.cardId)), true)
        })

      const reset = (to: Incoming, actor: Actor, locale: Locale) =>
        agent.reset(actor, conversationOf(to)).pipe(
          Effect.as(messages[locale].reset),
          Effect.catchTag("AssistantUnavailable", (error) => Effect.succeed(assistantFailure(error.failure, locale))),
          Effect.flatMap((sentence) => withApi(replyText(to, sentence)))
        )

      return Chats.of({ ask, apply, reset })
    })
  )
}
