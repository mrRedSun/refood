import { Button, Check, Icon } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { offerOfCandidate, productTitles } from "@refood/domain"
import { Effect, Option } from "effect"
import { useMemo, type ReactNode } from "react"
import { useRemote } from "../../api/useRemote.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { UndoableCard } from "../undo/UndoableCard.tsx"
import { CartProposal } from "./cards/CartProposal.tsx"
import { useChatSession } from "./ChatSession.tsx"
import {
  describeChange,
  knownFor,
  namedInChat,
  nothingKnown,
  parseProposal,
  type Description,
  type Shown
} from "./proposal.ts"
import { toolKind } from "./tools.ts"
import type { Conversation, Proposal, Recorded } from "./model/turn.ts"

interface RowProps {
  readonly turnKey: number
  readonly index: number
  readonly proposal: Proposal
}

const Frame = ({ children, applied = false }: { readonly children: ReactNode; readonly applied?: boolean }) => {
  const { t } = useI18n()
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4 shadow-card">
      <p className="text-callout font-semibold text-text">{t.chat.proposalTitle}</p>
      {/* Once applied, "nothing has changed yet" is no longer true; the card says it was applied. */}
      {applied ? null : <p className="text-footnote text-text-muted">{t.chat.proposalHint}</p>}
      {children}
    </div>
  )
}

/** What a tapped change came to. An import has only started by then, so it says that and no more. */
const Applied = ({ proposal }: { readonly proposal: Proposal }) => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const importing = toolKind(proposal.action.tool) === "importRecipe"
  return (
    <div className="flex flex-col items-start gap-2">
      <p role="status" className="flex min-h-11 items-center gap-2 text-callout text-success">
        <Icon icon={Check} size={16} />
        {importing ? t.chat.importStarted : t.chat.applied}
      </p>
      {importing
        ? Option.match(proposal.importJob, {
            onNone: () => <p className="text-footnote text-text-muted">{t.chat.importArrives}</p>,
            onSome: (job) => (
              <Button
                variant="secondary"
                onClick={() => {
                  void navigate({ to: "/recipes", search: { job } })
                }}
              >
                {t.kitchen.library.resumeImport}
              </Button>
            )
          })
        : null}
    </div>
  )
}

const Described = ({ turnKey, index, proposal, description }: RowProps & { readonly description: Description }) => {
  const { t } = useI18n()
  const { apply, undo } = useChatSession()
  const confirm =
    proposal.status === "applied"
      ? Option.none()
      : Option.some({
          label: description.label,
          busy: proposal.status === "applying",
          onConfirm: () => {
            apply(turnKey, index, proposal, description)
          }
        })
  return (
    <Frame applied={proposal.status === "applied"}>
      {description.lines.map((line) => (
        <p key={line} className="text-callout text-text">
          {line}
        </p>
      ))}
      {description.cart === undefined ? null : (
        <CartProposal lines={description.cart} cardId={proposal.cardId} confirm={confirm} />
      )}
      {proposal.status === "applied" ? <Applied proposal={proposal} /> : null}
      {description.cart === undefined
        ? Option.match(confirm, {
            onNone: () => null,
            onSome: ({ busy, label, onConfirm }) => (
              <Button variant="secondary" disabled={busy} aria-busy={busy} onClick={onConfirm}>
                {label}
              </Button>
            )
          })
        : null}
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

/** The Undo of a change tapped before the thread was read back, when the app can no longer name it. */
const AppliedUndo = ({ turnKey, recorded }: { readonly turnKey: number; readonly recorded: Recorded }) => {
  const { t } = useI18n()
  const { undo } = useChatSession()
  return (
    <UndoableCard
      title={t.chat.changesTitle}
      changes={[{ kind: "changed", text: t.chat.changesSaved }]}
      state={recorded.undo}
      onUndo={() => {
        undo(turnKey, recorded.checkpointId)
      }}
    />
  )
}

const shownIn = (conversation: Conversation): Shown => {
  const cards = conversation.flatMap((entry) => (entry._tag === "Agent" ? entry.turn.cards : []))
  return {
    products: productTitles(cards),
    offers: new Map(
      cards.flatMap(({ card }) =>
        card._tag === "Products"
          ? card.products.map((product) => [product.productId, offerOfCandidate(product)] as const)
          : []
      )
    ),
    notes: new Map(
      cards.flatMap(({ card }) => (card._tag === "KitchenNote" ? [[card.noteId, card.text] as const] : []))
    ),
    suggestions: new Map(
      cards.flatMap(({ card, id }) => (card._tag === "Suggestion" ? [[id, card.content.title] as const] : []))
    )
  }
}

/** A proposal the Member has not tapped: reads what it names before offering it. */
const Untapped = (props: RowProps) => {
  const { t, locale } = useI18n()
  const { conversation } = useChatSession()
  const change = useMemo(() => parseProposal(props.proposal.action), [props.proposal.action])
  const shown = useMemo(() => shownIn(conversation), [conversation])
  const preview = props.proposal.cart
  const named = Option.exists(change, (parsed) => namedInChat(parsed, shown, preview))
  const query = useMemo(
    () =>
      Option.match(change, {
        onNone: () => Effect.succeed(nothingKnown),
        onSome: (parsed) => (named ? Effect.succeed(nothingKnown) : knownFor(parsed))
      }),
    [change, named]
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
        Option.flatMap(change, (parsed) => describeChange(parsed, state.value, shown, { t, locale }, preview)),
        {
          onNone: () => {
            if (!props.proposal.restored) {
              return (
                <Frame>
                  <p className="text-callout text-text">{t.chat.proposal.unknown}</p>
                </Frame>
              )
            }
            // Read back with the thread and naming nothing there is now: a waiting one no longer
            // fits, and an applied one keeps only its Undo.
            return Option.match(props.proposal.recorded, {
              onNone: () => null,
              onSome: (recorded) => <AppliedUndo turnKey={props.turnKey} recorded={recorded} />
            })
          },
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
