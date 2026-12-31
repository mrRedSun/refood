import type { KitchenNoteId } from "@refood/domain"
import { Button, Check, Icon } from "@refood/ui"
import { Effect, Option } from "effect"
import { useMemo, type ReactNode } from "react"
import { useRemote } from "../../api/useRemote.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { UndoableCard } from "../undo/UndoableCard.tsx"
import { useChatSession } from "./ChatSession.tsx"
import { describeChange, knownFor, nothingKnown, parseProposal, type Description } from "./proposal.ts"
import type { Conversation, Proposal } from "./turn.ts"

interface RowProps {
  readonly turnKey: number
  readonly index: number
  readonly proposal: Proposal
}

const Frame = ({ children }: { readonly children: ReactNode }) => {
  const { t } = useI18n()
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4">
      <p className="text-callout font-semibold text-text">{t.chat.proposalTitle}</p>
      <p className="text-footnote text-text-muted">{t.chat.proposalHint}</p>
      {children}
    </div>
  )
}

const Described = ({ turnKey, index, proposal, description }: RowProps & { readonly description: Description }) => {
  const { t } = useI18n()
  const { apply, undo } = useChatSession()
  return (
    <Frame>
      {description.lines.map((line) => (
        <p key={line} className="text-callout text-text">
          {line}
        </p>
      ))}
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
            apply(turnKey, index, proposal.action, description)
          }}
        >
          {description.label}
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
            changes={[{ kind: "changed", text: description.label }]}
            state={recorded.undo}
            onUndo={() => {
              undo(turnKey, recorded.checkpointId)
            }}
          />
        )
      })}
    </Frame>
  )
}

/** The notes this conversation has shown, which is where the app knows a note's words from. */
const shownNotes = (conversation: Conversation): ReadonlyMap<KitchenNoteId, string> =>
  new Map(
    conversation.flatMap((entry) =>
      entry._tag === "Agent"
        ? entry.turn.cards.flatMap((card) => (card._tag === "KitchenNote" ? [[card.noteId, card.text] as const] : []))
        : []
    )
  )

/** A proposal the Member has not tapped: reads what it names before offering it. */
const Untapped = (props: RowProps) => {
  const { t, locale } = useI18n()
  const { conversation } = useChatSession()
  const change = useMemo(() => parseProposal(props.proposal.action), [props.proposal.action])
  const query = useMemo(
    () => Option.match(change, { onNone: () => Effect.succeed(nothingKnown), onSome: knownFor }),
    [change]
  )
  const { state, reload } = useRemote(query)
  switch (state._tag) {
    case "Loading":
      return (
        <Frame>
          <p role="status" className="text-footnote text-text-muted">
            {t.loading}
          </p>
        </Frame>
      )
    case "Failed":
      return (
        <Frame>
          <p role="alert" className="text-footnote text-danger">
            {t.chat.proposal.checkFailed}
          </p>
          <Button variant="secondary" onClick={reload}>
            {t.tryAgain}
          </Button>
        </Frame>
      )
    case "Ready":
      return Option.match(
        Option.flatMap(change, (parsed) =>
          describeChange(parsed, state.value, shownNotes(conversation), { t, locale })
        ),
        {
          onNone: () => (
            <Frame>
              <p className="text-callout text-text">{t.chat.proposal.unknown}</p>
            </Frame>
          ),
          onSome: (description) => <Described {...props} description={description} />
        }
      )
  }
}

/** A change the chef proposes. Once tapped it keeps the words the Member tapped. */
export const ProposalRow = (props: RowProps) =>
  Option.match(props.proposal.tapped, {
    onNone: () => <Untapped {...props} />,
    onSome: (description) => <Described {...props} description={description} />
  })
