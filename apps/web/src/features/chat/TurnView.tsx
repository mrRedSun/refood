import { dateInWords, drawnCards, replacedSuggestions } from "@refood/domain"
import {
  AssistantMessage,
  Button,
  Check,
  Clock,
  Icon,
  RotateCcw,
  useSpring,
  X,
  type Change,
  type IconGlyph
} from "@refood/ui"
import { Option } from "effect"
import { motion } from "motion/react"
import { useMemo, useState } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { UndoableCard } from "../undo/UndoableCard.tsx"
import { ChefAtWork } from "./ChefAtWork.tsx"
import { useChatSession } from "./ChatSession.tsx"
import { ProposalRow } from "./ProposalRow.tsx"
import { CartChangeCard } from "./cards/CartChangeCard.tsx"
import { ImportJobCard } from "./cards/ImportJobCard.tsx"
import { KitchenNoteCard } from "./cards/KitchenNoteCard.tsx"
import { MealPrepCard } from "./cards/MealPrepCard.tsx"
import { PantryCard } from "./cards/PantryCard.tsx"
import { WeekDraftCard } from "./cards/WeekDraftCard.tsx"
import { PhotoPantryCard } from "./cards/PhotoPantryCard.tsx"
import { ProductsCard } from "./cards/ProductsCard.tsx"
import { ChatRecipeCard, ReplacedSuggestion, WritingCard } from "./cards/RecipeCard.tsx"
import { RecipeListCard } from "./cards/RecipeListCard.tsx"
import { ShoppingListCard } from "./cards/ShoppingListCard.tsx"
import { WeeklyPlanCard } from "./cards/WeeklyPlanCard.tsx"
import { onePerKind, toolKind, shownByItsCard } from "./tools.ts"
import { cardChange, changedWithoutCard, type AgentTurn, type ToolRun } from "./model/turn.ts"

const stateIcon: Readonly<Record<"running" | "succeeded" | "failed" | "refused", IconGlyph>> = {
  running: Clock,
  succeeded: Check,
  failed: X,
  refused: Clock
}

const ToolPill = ({ run }: { readonly run: ToolRun }) => {
  const { t } = useI18n()
  const { reduced, transition } = useSpring("gentle")
  const state = Option.getOrElse(run.outcome, () => "running" as const)
  return (
    <motion.li
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
      transition={transition}
      className="flex min-h-8 items-center gap-1.5 rounded-tag bg-surface-muted px-3 text-footnote text-text-muted"
    >
      <Icon
        icon={stateIcon[state]}
        size={14}
        className={state === "running" ? "animate-shimmer motion-reduce:animate-none" : undefined}
      />
      <span>{t.chat.tools[toolKind(run.tool)]}</span>
      <span className="sr-only">{t.chat.toolStates[state]}</span>
    </motion.li>
  )
}

const useTurnChanges = (turn: AgentTurn): { readonly title: string; readonly changes: readonly Change[] } => {
  const { t, locale } = useI18n()
  // Products the turn put into the Silpo cart, for the card's title.
  const added = turn.cards
    .flatMap(({ card }) => (card._tag === "CartChange" ? card.diff : []))
    .filter((change) => change.to > change.from).length
  const changes = turn.cards.flatMap(({ card, id }): readonly Change[] => {
    const change = cardChange(turn, id)
    if (change === "none") return []
    switch (card._tag) {
      case "Recipe":
        return [{ kind: "changed", text: change === "photo" ? t.chat.photoOf(card.content.title) : card.content.title }]
      case "Pantry":
        // Its card names each food and number, so the Undo does not repeat them.
        return card.shows._tag === "Changes" ? [{ kind: "changed", text: t.chatCards.pantry.changed }] : []
      case "KitchenNote":
        // The card above shows the note itself.
        return [{ kind: "added", text: t.chatCards.note.added }]
      // Its card names each product and number, so the Undo does not repeat them.
      case "CartChange":
        return [{ kind: "changed", text: t.chatCards.cart.changed }]
      // The photo card and the chef's week have their own button and their own Undo.
      case "PantryPhoto":
      case "WeekDraft":
      case "ImportJob":
      case "Suggestion":
      case "RecipeList":
      case "WeeklyPlan":
      case "MealPrep":
      case "ShoppingList":
      case "Products":
      case "CartNames":
      case "Proposal":
        return []
    }
  })
  const rest = changedWithoutCard(turn).map((tool): Change => ({ kind: "changed", text: t.chat.tools[toolKind(tool)] }))
  const dishes = turn.tools
    .flatMap((run) => run.changes)
    .map(({ date, dish, kind }): Change => ({
      kind,
      text: Option.match(date, { onNone: () => dish, onSome: (day) => `${dish} — ${dateInWords(locale, day)}` })
    }))
  const all = [...dishes, ...changes, ...rest]
  return {
    title: added > 0 ? t.chat.cartTitle(added) : t.chat.changesTitle,
    changes: all.length > 0 ? all : [{ kind: "changed", text: t.chat.changesSaved }]
  }
}

/** One reply of the chef: what it did, what it says, and what the Member can undo or apply. */
export const TurnView = ({
  turnKey,
  turn,
  latest
}: {
  readonly turnKey: number
  readonly turn: AgentTurn
  /** The last entry of the conversation. */
  readonly latest: boolean
}) => {
  const { t } = useI18n()
  const { undo, reload, streaming, conversation } = useChatSession()
  // A suggestion the chef replaced later in the chat steps back.
  const replaced = useMemo(
    () => replacedSuggestions(conversation.flatMap((entry) => (entry._tag === "Agent" ? entry.turn.cards : []))),
    [conversation]
  )
  // Reloading replaces the conversation with what was saved, which holds no Undo of a turn that broke off.
  const reloadable =
    turn.status._tag === "Failed" &&
    turn.status.reason === "connectionLost" &&
    Option.isNone(turn.recorded) &&
    turn.proposals.length === 0
  const changes = useTurnChanges(turn)
  // A reply watched as it came keeps the room the chef's line took, so nothing jumps when it ends.
  const [watched] = useState(turn.status._tag === "Streaming")
  // While the reply streams, the chef's line names the running tool. A Recipe being written has its
  // placeholder and then its card, so no chip repeats it, or the attempts it took.
  const tools = onePerKind(
    turn.tools.filter(
      (run) => !shownByItsCard(run.tool) && (turn.status._tag !== "Streaming" || Option.isSome(run.outcome))
    )
  )
  return (
    <div className="flex flex-col gap-3">
      {tools.length === 0 ? null : (
        <ul className="flex flex-wrap gap-2">
          {tools.map((run) => (
            <ToolPill key={run.callId} run={run} />
          ))}
        </ul>
      )}
      <AssistantMessage text={turn.text} streaming={turn.status._tag === "Streaming"}>
        {turn.cards.length === 0 && turn.writing.length === 0 ? null : (
          // Recipe cards stand side by side where the column is wide enough.
          <div className="@container">
            <div className="grid grid-flow-row-dense gap-4 @lg:grid-cols-2 @4xl:grid-cols-3">
              {drawnCards(turn.cards).map((drawn) => {
                if (drawn._tag === "Searches") {
                  return <ProductsCard key={drawn.id} searches={drawn.searches} />
                }
                const { card, id } = drawn
                switch (card._tag) {
                  case "Suggestion":
                  case "Recipe": {
                    const saved = Option.fromUndefinedOr(turn.cardWrites.find((write) => write.cardId === id)?.recorded)
                    const stepsBack = card._tag === "Suggestion" && replaced.has(id)
                    // One that was saved stays as it is, and says that a newer version exists.
                    const unsaved = card._tag === "Recipe" ? false : Option.isNone(card.savedAs) && Option.isNone(saved)
                    return stepsBack && unsaved ? (
                      <ReplacedSuggestion key={id} turnKey={turnKey} cardId={id} card={card} saved={saved} />
                    ) : (
                      <ChatRecipeCard
                        key={id}
                        turnKey={turnKey}
                        cardId={id}
                        card={card}
                        saved={saved}
                        newer={stepsBack}
                      />
                    )
                  }
                  case "ImportJob":
                    return <ImportJobCard key={id} jobId={card.jobId} />
                  case "RecipeList":
                    return <RecipeListCard key={id} card={card} />
                  case "WeeklyPlan":
                    return <WeeklyPlanCard key={id} card={card} />
                  case "MealPrep":
                    return <MealPrepCard key={id} card={card} />
                  case "ShoppingList":
                    return <ShoppingListCard key={id} card={card} />
                  case "CartChange":
                    return <CartChangeCard key={id} card={card} />
                  case "Pantry":
                    return <PantryCard key={id} card={card} />
                  case "KitchenNote":
                    return <KitchenNoteCard key={id} card={card} />
                  case "WeekDraft":
                    return (
                      <WeekDraftCard
                        key={id}
                        turnKey={turnKey}
                        cardId={id}
                        card={card}
                        write={turn.cardWrites.find((write) => write.cardId === id)?.recorded}
                        writing={turn.status._tag === "Streaming"}
                      />
                    )
                  case "PantryPhoto":
                    return (
                      <PhotoPantryCard
                        key={id}
                        turnKey={turnKey}
                        cardId={id}
                        card={card}
                        write={turn.cardWrites.find((write) => write.cardId === id)?.recorded}
                        writing={turn.status._tag === "Streaming"}
                      />
                    )
                }
              })}
              {turn.writing.map((place) => (
                <WritingCard key={place.id} title={place.title} />
              ))}
            </div>
          </div>
        )}
        {Option.match(turn.recorded, {
          onNone: () => null,
          onSome: (recorded) => (
            <UndoableCard
              {...changes}
              state={recorded.undo}
              onUndo={() => {
                undo(turnKey, recorded.checkpointId)
              }}
            />
          )
        })}
        {turn.proposals.map((proposal, index) => (
          <ProposalRow key={index} turnKey={turnKey} index={index} proposal={proposal} />
        ))}
      </AssistantMessage>
      {turn.imported ? <p className="text-footnote text-text-muted">{t.chat.imported}</p> : null}
      <div className={latest && watched ? "flex min-h-11 flex-col items-start justify-center gap-3" : "contents"}>
        <ChefAtWork turn={turn} />
        {turn.status._tag === "Failed" ? (
          <p role="alert" className="text-callout text-danger">
            {t.chat.failures[turn.status.reason]}
          </p>
        ) : null}
        {reloadable && !streaming ? (
          <Button variant="secondary" icon={RotateCcw} onClick={reload}>
            {t.chat.reload}
          </Button>
        ) : null}
        {turn.status._tag === "Stopped" ? <p className="text-footnote text-text-muted">{t.chat.stopped}</p> : null}
      </div>
    </div>
  )
}
