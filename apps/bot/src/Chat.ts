import { clipText, type Locale } from "@refood/domain"
import { Context, Effect, Layer, Option, Stream } from "effect"
import { conclude, reply, replyText } from "./Delivery.ts"
import { type Messages, messages } from "./Messages.ts"
import { type Actor, type AgentCard, AgentEvent, type AgentFailure, ChatAgent, type Proposal } from "./Ports.ts"
import type { Incoming } from "./Router.ts"
import { escapeHtml, splitMessage } from "./Text.ts"
import { type Button, TelegramApi } from "./telegram/TelegramApi.ts"

const maxProposals = 200
const maxAnswer = 20_000

const cardLine = (card: AgentCard, text: Messages): string => {
  switch (card._tag) {
    case "Recipe":
      return text.recipeCard(card.title)
    case "CartChange": {
      const added = card.diff.filter((change) => change.from === 0).length
      const removed = card.diff.filter((change) => change.to === 0).length
      return text.cartCard(added, removed, card.diff.length - added - removed)
    }
    case "KitchenNote":
      return text.noteCard(card.text)
    case "ImportJob":
      return text.importCard
  }
}

interface Turn {
  readonly answer: string
  readonly cards: readonly string[]
  readonly buttons: readonly Button[]
  readonly failure: Option.Option<AgentFailure>
}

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
      const api = yield* TelegramApi
      const withApi = Effect.provideService(TelegramApi, api)
      // Proposed changes waiting for a tap. Bounded and in memory: a restart forgets them.
      const proposals = new Map<string, { readonly memberId: string; readonly action: Proposal }>()
      let proposed = 0

      const remember = (actor: Actor, action: Proposal) => {
        proposed += 1
        const id = proposed.toString(36)
        proposals.set(id, { memberId: actor.memberId, action })
        for (const old of [...proposals.keys()].slice(0, Math.max(0, proposals.size - maxProposals))) {
          proposals.delete(old)
        }
        return id
      }

      const conversationOf = (to: Incoming) =>
        `telegram:${to.chat.id.toString()}:${Option.getOrElse(to.threadId, () => 0).toString()}`

      /** Shows a status line, reads the turn to its end, and puts the answer in its place. */
      const deliver = (to: Incoming, actor: Actor, locale: Locale, events: Stream.Stream<AgentEvent>) =>
        Effect.gen(function* () {
          const text = messages[locale]
          const status = yield* withApi(reply(to, escapeHtml(text.thinking)))
          const turn = yield* events.pipe(
            Stream.runFold(
              (): Turn => ({ answer: "", cards: [], buttons: [], failure: Option.none() }),
              (current, event) =>
                AgentEvent.match(event, {
                  TextDelta: ({ text: delta }): Turn => ({
                    ...current,
                    answer: clipText(current.answer + delta, maxAnswer, { measure: "utf16", ellipsis: "…" })
                  }),
                  Card: ({ card }): Turn => ({ ...current, cards: [...current.cards, cardLine(card, text)] }),
                  Proposal: ({ action }): Turn => ({
                    ...current,
                    buttons: [
                      ...current.buttons,
                      { text: text.apply(action.tool), data: `a:${remember(actor, action)}` }
                    ]
                  }),
                  Checkpoint: ({ checkpointId }): Turn => ({
                    ...current,
                    buttons: [...current.buttons, { text: text.undo, data: `u:${checkpointId}` }]
                  }),
                  Done: () => current,
                  Failed: ({ reason }): Turn => ({ ...current, failure: Option.some(reason) })
                })
            ),
            Effect.timeoutOption("6 minutes"),
            Effect.map(
              Option.getOrElse((): Turn => ({
                answer: "",
                cards: [],
                buttons: [],
                failure: Option.some("timedOut")
              }))
            ),
            Effect.onInterrupt(() =>
              withApi(conclude(to, status, escapeHtml(text.cancelled), [], text.cancelled)).pipe(
                Effect.timeout("3 seconds"),
                Effect.ignore
              )
            )
          )
          const body = [
            turn.answer,
            turn.cards.join("\n"),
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
          return Effect.as(deliver(to, actor, locale, agent.apply(actor, proposal.action)), true)
        })

      const reset = (to: Incoming, actor: Actor, locale: Locale) =>
        agent.reset(actor, conversationOf(to)).pipe(Effect.andThen(withApi(replyText(to, messages[locale].reset))))

      return Chats.of({ ask, apply, reset })
    })
  )
}
