import {
  AssistantMessage,
  Button,
  Check,
  Clock,
  CookingPot,
  Icon,
  RecipeMessageCard,
  useSpring,
  X,
  type Change,
  type IconGlyph
} from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { motion } from "motion/react"
import type { ProposedAction } from "../../api/agentContract.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { UndoableCard } from "../undo/UndoableCard.tsx"
import { useChatSession } from "./ChatSession.tsx"
import { toolKind } from "./tools.ts"
import { changedWithoutCard, type AgentTurn, type Proposal, type ToolRun } from "./turn.ts"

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

/** The words a proposal carries, such as a note's text, so the Member sees what they would apply. */
export const proposalDetail = ({ input }: ProposedAction): string | undefined => {
  if (typeof input !== "object" || input === null || !("change" in input)) return undefined
  const change = input["change"]
  if (typeof change !== "object" || change === null || !("text" in change)) return undefined
  return typeof change["text"] === "string" ? change["text"] : undefined
}

const useTurnChanges = (turn: AgentTurn): { readonly title: string; readonly changes: readonly Change[] } => {
  const { t } = useI18n()
  // Products the turn put into the Silpo cart, for the card's title.
  const added = turn.cards
    .flatMap((card) => (card._tag === "CartChange" ? card.diff : []))
    .filter((change) => change.to > change.from).length
  const changes = turn.cards.flatMap((card): readonly Change[] => {
    switch (card._tag) {
      case "Recipe":
        return [{ kind: "changed", text: card.title }]
      case "KitchenNote":
        return [{ kind: "added", text: card.text }]
      case "CartChange":
        return card.diff.map((change): Change => ({
          kind: change.from === 0 ? "added" : change.to === 0 ? "removed" : "changed",
          text: t.chat.cartLine(change.from, change.to)
        }))
      case "ImportJob":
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

const ProposalRow = ({
  turnKey,
  index,
  proposal
}: {
  readonly turnKey: number
  readonly index: number
  readonly proposal: Proposal
}) => {
  const { t } = useI18n()
  const { apply, undo } = useChatSession()
  const change = t.chat.tools[toolKind(proposal.action.tool)]
  const detail = proposalDetail(proposal.action)
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4">
      <p className="text-callout font-semibold text-text">{t.chat.proposalTitle}</p>
      <p className="text-footnote text-text-muted">{t.chat.proposalHint}</p>
      {detail === undefined ? null : <p className="text-callout text-text">{detail}</p>}
      {proposal.status === "applied" ? (
        <p role="status" className="flex min-h-11 items-center gap-2 text-callout text-success">
          <Icon icon={Check} size={16} />
          {t.chat.applied}
        </p>
      ) : (
        <Button
          variant="secondary"
          disabled={proposal.status === "applying"}
          aria-busy={proposal.status === "applying"}
          onClick={() => {
            apply(turnKey, index, proposal.action)
          }}
        >
          {t.chat.apply(change)}
        </Button>
      )}
      {proposal.status === "failed" ? (
        <p role="alert" className="text-footnote text-danger">
          {t.chat.applyFailed}
        </p>
      ) : null}
      {Option.match(proposal.recorded, {
        onNone: () => null,
        onSome: (recorded) => (
          <UndoableCard
            title={t.chat.changesTitle}
            changes={[{ kind: "changed", text: change }]}
            state={recorded.undo}
            onUndo={() => {
              undo(turnKey, recorded.checkpointId)
            }}
          />
        )
      })}
    </div>
  )
}

/** One reply of the chef: what it did, what it says, and what the Member can undo or apply. */
export const TurnView = ({ turnKey, turn }: { readonly turnKey: number; readonly turn: AgentTurn }) => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const { undo } = useChatSession()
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
        {turn.cards.map((card, index) => {
          switch (card._tag) {
            case "Recipe":
              return (
                <RecipeMessageCard
                  key={`${card.recipeId}-${String(index)}`}
                  title={card.title}
                  details={[t.chat.recipeCard]}
                  icon={CookingPot}
                  onOpen={() => {
                    void navigate({ to: "/recipes" })
                  }}
                />
              )
            case "ImportJob":
              return (
                <p key={card.jobId} className="text-callout text-text-muted">
                  {t.chat.importStarted}
                </p>
              )
            case "KitchenNote":
            case "CartChange":
              return null
          }
        })}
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
      {turn.status._tag === "Stopped" ? <p className="text-footnote text-text-muted">{t.chat.stopped}</p> : null}
    </div>
  )
}
