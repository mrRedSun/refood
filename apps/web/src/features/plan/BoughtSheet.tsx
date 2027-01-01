import {
  boughtProposals,
  PantryPlace,
  type BoughtLines,
  type BoughtProposal,
  type ShoppingListItem,
  type ShoppingListItemId
} from "@refood/domain"
import { Button, RotateCcw, Sheet, Skeleton } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import { useRemote } from "../../api/useRemote.ts"
import { calls } from "../../api/WebApi.ts"
import { confirmable, edited, reviewed, type ReviewEdits, type ReviewRow } from "../../components/review.ts"
import { ReviewList } from "../../components/ReviewList.tsx"
import { useI18n } from "../../i18n/I18n.tsx"

interface Props {
  readonly items: readonly ShoppingListItem[]
  readonly onAdd: (lines: BoughtLines["lines"]) => void
}

const Review = ({
  proposals,
  onAdd
}: {
  readonly proposals: readonly BoughtProposal[]
  readonly onAdd: Props["onAdd"]
}) => {
  const { t, locale } = useI18n()
  const [edits, setEdits] = useState<ReviewEdits<ShoppingListItemId>>(new Map())
  const [places, setPlaces] = useState<ReadonlyMap<ShoppingListItemId, PantryPlace>>(new Map())
  const number = new Intl.NumberFormat(locale, { useGrouping: false })
  const rows = proposals.map((proposal): ReviewRow<ShoppingListItemId> => ({
    id: proposal.itemId,
    name: proposal.name,
    hint: Option.none(),
    chosen: true,
    amount:
      proposal.stock._tag === "Staple"
        ? { _tag: "Fixed", text: t.shopping.onHand }
        : { _tag: "Editable", unit: proposal.stock.amount.unit, initial: number.format(proposal.stock.amount.quantity) }
  }))
  const entries = reviewed(rows, edits)
  const chosen = confirmable(entries)
  return (
    <div className="flex flex-col gap-3">
      <p className="text-callout text-text-muted">{t.shopping.boughtHint}</p>
      <ReviewList
        entries={entries}
        onEdit={(id, edit) => {
          setEdits((current) => edited(current, id, edit))
        }}
        under={(id) =>
          proposals
            .filter((proposal) => proposal.itemId === id)
            .map(({ name, place }) => (
              <select
                key={id}
                aria-label={t.shopping.placeOf(name)}
                value={places.get(id) ?? place}
                onChange={(event) => {
                  const picked = PantryPlace.literals.find((value) => value === event.target.value)
                  if (picked === undefined) return
                  setPlaces((current) => new Map(current).set(id, picked))
                  // Choosing where it goes says the row counts.
                  setEdits((current) => edited(current, id, { chosen: true }))
                }}
                className="h-11 max-w-full rounded-md bg-surface-muted px-2 text-footnote text-text focus-visible:outline-2 focus-visible:outline-focus dense:h-9"
              >
                {PantryPlace.literals.map((value) => (
                  <option key={value} value={value}>
                    {t.chatCards.pantry.places[value]}
                  </option>
                ))}
              </select>
            ))
        }
      />
      <Button
        size="lg"
        fullWidth
        disabled={Option.isNone(chosen)}
        onClick={() => {
          Option.map(chosen, (kept) => {
            const typed = new Map(kept.map((entry) => [entry.row.id, entry.amount]))
            onAdd(
              proposals
                .filter((proposal) => typed.has(proposal.itemId))
                .map(({ itemId, stock, place, joins }) => ({
                  itemId,
                  place: places.get(itemId) ?? place,
                  ...(joins && (places.get(itemId) ?? place) !== place ? { move: true as const } : {}),
                  stock: Option.match(typed.get(itemId) ?? Option.none(), {
                    onNone: () => stock,
                    onSome: (amount) => ({ _tag: "Measured" as const, amount })
                  })
                }))
            )
          })
        }}
      >
        {t.shopping.confirmBought}
      </Button>
    </div>
  )
}

/** Reads the Pantry when opened, to say where each bought line goes. */
const Loaded = ({ items, onAdd }: Props) => {
  const { t } = useI18n()
  const { state, reload } = useRemote(calls.pantry)
  switch (state._tag) {
    case "Loading":
      return (
        <div role="status" aria-label={t.loading}>
          <Skeleton className="h-14 w-full rounded-lg" />
        </div>
      )
    case "Failed":
      return (
        <div role="alert" className="flex flex-col items-center gap-2">
          <p className="text-callout text-danger">{t.shopping.pantryUnread}</p>
          <Button variant="secondary" icon={RotateCcw} onClick={reload}>
            {t.tryAgain}
          </Button>
        </div>
      )
    case "Ready":
      return <Review proposals={boughtProposals(items, state.value)} onAdd={onAdd} />
  }
}

/** The short review of what was bought, before it goes into the Pantry. */
export const BoughtSheet = ({
  open,
  onClose,
  ...props
}: Props & { readonly open: boolean; readonly onClose: () => void }) => {
  const { t } = useI18n()
  return (
    <Sheet open={open} onClose={onClose} title={t.shopping.boughtTitle} closeLabel={t.close}>
      <Loaded {...props} />
    </Sheet>
  )
}
