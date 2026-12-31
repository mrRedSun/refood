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
import { useI18n } from "../../i18n/I18n.tsx"
import { UndoableCard } from "../undo/UndoableCard.tsx"
import { useChatSession } from "./ChatSession.tsx"
import { ProposalRow } from "./ProposalRow.tsx"
import { CartCard } from "./cards/CartCard.tsx"
import { ImportCard } from "./cards/ImportCard.tsx"
import { NoteCard } from "./cards/NoteCard.tsx"
import { ProductsCard } from "./cards/ProductsCard.tsx"
import { ChatRecipeCard } from "./cards/RecipeCard.tsx"
import { RecipeListCard } from "./cards/RecipeListCard.tsx"
import { ShoppingCard } from "./cards/ShoppingCard.tsx"
import { WeekCard } from "./cards/WeekCard.tsx"
import { toolKind } from "./tools.ts"
import { changedWithoutCard, type AgentTurn, type ToolRun } from "./turn.ts"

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
      className="flex min-h-8 items-center gap-1.5 rounded-full bg-surface-muted px-3 text-footnote text-text-muted"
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
  const { t } = useI18n()
  // Products the turn put into the Silpo cart, for the card's title.
  const added = turn.cards
    .flatMap(({ card }) => (card._tag === "CartChange" ? card.diff : []))
    .filter((change) => change.to > change.from).length
  const changes = turn.cards.flatMap(({ card }): readonly Change[] => {
    switch (card._tag) {
      case "Recipe":
        return [{ kind: "changed", text: card.content.title }]
      case "KitchenNote":
        return [{ kind: "added", text: card.text }]
      case "CartChange":
        return card.diff.map((change): Change => ({
          kind: change.from === 0 ? "added" : change.to === 0 ? "removed" : "changed",
          text: t.chat.cartLine(change.title ?? t.shopping.unnamedProduct, change.from, change.to)
        }))
      case "ImportJob":
      case "Suggestion":
      case "RecipeList":
      case "WeeklyPlan":
      case "ShoppingList":
      case "Products":
        return []
    }
  })
  const rest = changedWithoutCard(turn).map((tool): Change => ({ kind: "changed", text: t.chat.tools[toolKind(tool)] }))
  const all = [...changes, ...rest]
  return {
    title: added > 0 ? t.chat.cartTitle(added) : t.chat.changesTitle,
    changes: all.length > 0 ? all : [{ kind: "changed", text: t.chat.changesSaved }]
  }
}

/** One reply of the chef: what it did, what it says, and what the Member can undo or apply. */
export const TurnView = ({ turnKey, turn }: { readonly turnKey: number; readonly turn: AgentTurn }) => {
  const { t } = useI18n()
  const { undo, reload, streaming } = useChatSession()
  // Reloading replaces the conversation with what was saved, which holds no Undo and no proposals.
  const reloadable =
    turn.status._tag === "Failed" &&
    turn.status.reason === "connectionLost" &&
    Option.isNone(turn.recorded) &&
    turn.proposals.length === 0
  const changes = useTurnChanges(turn)
  return (
    <div className="flex flex-col gap-3">
      {turn.tools.length === 0 ? null : (
        <ul className="flex flex-wrap gap-2">
          {turn.tools.map((run) => (
            <ToolPill key={run.callId} run={run} />
          ))}
        </ul>
      )}
      <AssistantMessage text={turn.text} streaming={turn.status._tag === "Streaming"}>
        {turn.cards.length === 0 ? null : (
          // Recipe cards stand side by side where the column is wide enough.
          <div className="@container">
            <div className="grid grid-flow-row-dense gap-3 @4xl:grid-cols-2">
              {turn.cards.map(({ card, id }) => {
                switch (card._tag) {
                  case "Suggestion":
                  case "Recipe":
                    return (
                      <ChatRecipeCard
                        key={id}
                        turnKey={turnKey}
                        cardId={id}
                        card={card}
                        saved={Option.fromUndefinedOr(turn.saves.find((save) => save.cardId === id)?.recorded)}
                      />
                    )
                  case "ImportJob":
                    return <ImportCard key={id} jobId={card.jobId} />
                  case "RecipeList":
                    return <RecipeListCard key={id} recipes={card.recipes} />
                  case "WeeklyPlan":
                    return <WeekCard key={id} card={card} />
                  case "ShoppingList":
                    return <ShoppingCard key={id} card={card} />
                  case "Products":
                    return <ProductsCard key={id} products={card.products} />
                  case "KitchenNote":
                    return <NoteCard key={id} text={card.text} />
                  case "CartChange":
                    return <CartCard key={id} card={card} />
                }
              })}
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
  )
}
