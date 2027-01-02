import {
  type ChatCardId,
  maxFoodNameLength,
  type PantryItem,
  PantryPlace,
  pantryScaled,
  type PantryStock,
  PhotoMeaning,
  type ToolCard
} from "@refood/domain"
import {
  Button,
  CheckMark,
  ChevronDown,
  ChevronRight,
  cx,
  Icon,
  IconButton,
  PenLine,
  SegmentedControl,
  TextField,
  Undo2
} from "@refood/ui"
import { DateTime, Option } from "effect"
import { useEffect, useId, useReducer, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formUnits } from "../../pantry/model/form.ts"
import { stockText } from "../../pantry/model/words.ts"
import { usePantryStore } from "../../pantry/PantryStore.tsx"
import { SelectField } from "../../plan/Fields.tsx"
import { useChatSession, type PhotoApplyOutcome } from "../ChatSession.tsx"
import { latestPhotoCard, type Recorded } from "../model/turn.ts"
import { PantryChanges } from "./PantryCard.tsx"
import {
  draftOfProposal,
  photoReducer,
  photoView,
  type PhotoEdit,
  type PhotoGroup,
  type PhotoRow
} from "../model/photoPantry.ts"
import { actionStyle, CardSection, Nothing } from "./Section.tsx"

type Card = Extract<ToolCard, { readonly _tag: "PantryPhoto" }>
type Applied = Option.Option.Value<Card["applied"]>

/** A row's columns: its mark, the food, and the amount; a wide card gives the place a column too. */
const columns =
  "-mx-2 grid min-h-14 min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 rounded-control px-2 py-2 dense:min-h-11 dense:py-1.5 @2xl:grid-cols-[auto_minmax(0,1fr)_7rem_10rem]"

/** One line of the card. `tick` is absent where there is nothing to choose. */
const Row = ({
  name,
  place,
  before,
  notes,
  figure,
  tick,
  action,
  children
}: {
  readonly name: string
  readonly place: string
  /** What the Pantry says now, where a narrow card has no room for it beside the new amount. */
  readonly before?: string | undefined
  readonly notes: readonly string[]
  readonly figure: ReactNode
  readonly tick?: { readonly label: string; readonly checked: boolean; readonly onChange: (checked: boolean) => void }
  readonly action?: ReactNode
  readonly children?: ReactNode
}) => {
  const id = useId()
  const words = (
    <>
      <span className="min-w-0">
        <span className="block text-body break-words text-text dense:text-callout">{name}</span>
        <span className="block text-footnote text-text-muted @2xl:hidden">
          {[place, ...(before === undefined ? [] : [before]), ...notes].join(" · ")}
        </span>
        {notes.length === 0 ? null : (
          <span className="hidden text-footnote text-text-muted @2xl:block">{notes.join(" · ")}</span>
        )}
      </span>
      <span className="hidden text-footnote text-text-muted @2xl:block">{place}</span>
      <span className="text-right text-body tabular-nums dense:text-callout">{figure}</span>
    </>
  )
  return (
    <li className="border-t border-border">
      <div className="flex items-center gap-4">
        {tick === undefined ? (
          <div className={columns}>
            <span aria-hidden="true" className="size-6 dense:size-5" />
            {words}
          </div>
        ) : (
          <label htmlFor={id} className={cx(columns, "cursor-pointer hover:bg-surface-muted")}>
            <input
              id={id}
              type="checkbox"
              aria-label={tick.label}
              checked={tick.checked}
              onChange={(event) => {
                tick.onChange(event.target.checked)
              }}
              className="peer sr-only"
            />
            <CheckMark checked={tick.checked} />
            {words}
          </label>
        )}
        {action === undefined ? null : <div className="-mr-3 flex shrink-0 justify-end dense:-mr-2">{action}</div>}
      </div>
      {children}
    </li>
  )
}

/** A line's fields, under its row and in line with its name. */
const Editor = ({
  row,
  edit,
  close
}: {
  readonly row: PhotoRow
  readonly edit: (edit: PhotoEdit) => void
  readonly close: () => void
}) => {
  const { t } = useI18n()
  const { compared, draft, index } = row
  const held = compared._tag === "New" ? undefined : compared.item.stock
  // A staple is kept by level, so it takes no amount.
  const counted = held?._tag !== "Staple"
  // A food the photo had no amount of is typed in the unit the Pantry keeps it in.
  const unit = draft.quantity.trim() === "" && held?._tag === "Measured" ? pantryScaled(held.amount).unit : draft.unit
  const problem = Option.getOrUndefined(row.problem)
  const correct = (correction: Extract<PhotoEdit, { _tag: "Corrected" }>["correction"]) => {
    edit({ _tag: "Corrected", line: index, correction })
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-3 pt-1 pb-4 pl-9 dense:pl-8 @2xl:flex-row @2xl:flex-wrap @2xl:items-start"
      onSubmit={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <TextField
        className="min-w-0 flex-1 @2xl:basis-48"
        label={t.pantry.name}
        value={draft.name}
        maxLength={maxFoodNameLength}
        autoComplete="off"
        {...(problem === "name" ? { error: t.pantry.nameNeeded } : {})}
        onValueChange={(name) => {
          correct({ name })
        }}
      />
      {counted ? (
        <div className="flex items-start gap-3">
          <TextField
            className="min-w-0 flex-1 @2xl:w-28 @2xl:flex-none"
            label={t.pantry.amount}
            inputMode="decimal"
            autoComplete="off"
            value={draft.quantity}
            {...(problem === "amount" ? { error: t.pantry.amountInvalid } : {})}
            onValueChange={(quantity) => {
              correct({ quantity, unit })
            }}
          />
          <div className="flex w-28 flex-col">
            <SelectField
              label={t.shopping.unit}
              value={unit}
              options={formUnits.map((value) => ({ value, label: t.shopping.units[value] }))}
              onChange={(unit) => {
                correct({ unit })
              }}
            />
          </div>
        </div>
      ) : null}
      <div className="flex @2xl:w-44">
        <SelectField
          label={t.pantry.place}
          value={row.compared._tag === "New" || draft.moved ? draft.place : row.compared.item.place}
          options={PantryPlace.literals.map((value) => ({ value, label: t.pantry.places[value] }))}
          onChange={(place) => {
            correct({ place })
          }}
        />
      </div>
      {/* As far down as a field's label, so the button stands level with the fields. */}
      <Button type="submit" variant="secondary" className="self-start @2xl:mt-5.5">
        {t.chatCards.photoPantry.done}
      </Button>
    </form>
  )
}

const FoodRow = ({
  row,
  group,
  open,
  edit
}: {
  readonly row: PhotoRow
  readonly group: PhotoGroup
  readonly open: boolean
  readonly edit: (edit: PhotoEdit) => void
}) => {
  const { t, locale } = useI18n()
  const words = t.chatCards.photoPantry
  const { compared, draft, index } = row
  const text = (stock: PantryStock) => stockText({ locale, t }, stock)
  const opener = useId()
  const toggle = () => {
    edit({ _tag: "Opened", editing: open ? Option.none() : Option.some({ line: index, group }) })
  }
  const shown = ((): {
    readonly place: string
    readonly before?: string
    readonly figure: ReactNode
    readonly notes: readonly string[]
  } => {
    switch (compared._tag) {
      case "New":
        return {
          place: t.pantry.places[compared.place],
          figure: <span className="font-semibold text-text">{text(compared.stock)}</span>,
          notes: Option.toArray(Option.map(compared.otherwise, (item) => words.alsoAs(text(item.stock))))
        }
      case "Changed": {
        const { item, stock, place } = compared
        const [was, is] = [text(item.stock), text(stock)]
        return {
          place:
            place === item.place
              ? t.pantry.places[place]
              : `${t.pantry.places[item.place]} → ${t.pantry.places[place]}`,
          figure:
            was === is ? (
              <span className="text-text-muted">{is}</span>
            ) : (
              <>
                <span className="hidden text-text-muted @2xl:inline">{was} → </span>
                <span className="font-semibold text-text">{is}</span>
              </>
            ),
          ...(was === is ? {} : { before: words.was(was) }),
          notes: item.name === draft.name ? [] : [item.name]
        }
      }
      case "Same":
        return {
          place: t.pantry.places[compared.item.place],
          figure: <span className="text-text-muted">{text(compared.item.stock)}</span>,
          notes: []
        }
    }
  })()
  // The open fields say what is wrong themselves.
  const problems = open ? [] : Option.toArray(row.problem)
  return (
    <Row
      name={draft.name}
      place={shown.place}
      before={shown.before}
      notes={[
        ...shown.notes,
        ...(draft.sure ? [] : [words.unsure]),
        ...problems.map((problem) => (problem === "name" ? t.pantry.nameNeeded : t.pantry.amountInvalid))
      ]}
      figure={shown.figure}
      {...(compared._tag === "Same"
        ? {}
        : {
            tick: {
              label: draft.name,
              checked: draft.ticked,
              onChange: (ticked: boolean) => {
                edit({ _tag: "Ticked", line: index, ticked })
              }
            }
          })}
      action={
        <IconButton id={opener} icon={PenLine} label={words.edit(draft.name)} aria-expanded={open} onClick={toggle} />
      }
    >
      {open ? (
        <Editor
          row={row}
          edit={edit}
          close={() => {
            flushSync(toggle)
            // The keyboard goes back to the line it came from.
            document.getElementById(opener)?.focus()
          }}
        />
      ) : null}
    </Row>
  )
}

const Group = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <div>
    <h4 className="py-1 text-footnote font-semibold text-text-muted">{title}</h4>
    <ul>{children}</ul>
  </div>
)

/** A group that starts folded. Its mark trails its name, which keeps the card's left edge. */
const Folded = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <h4>
        <button
          type="button"
          aria-expanded={open}
          className={cx(actionStyle, "text-footnote text-text-muted")}
          onClick={() => {
            setOpen(!open)
          }}
        >
          {title}
          <Icon icon={open ? ChevronDown : ChevronRight} size={16} />
        </button>
      </h4>
      {open ? children : null}
    </div>
  )
}

type Status = "idle" | "applying" | Exclude<PhotoApplyOutcome, "applied">

const Review = ({
  turnKey,
  cardId,
  card,
  items,
  writing,
  undone
}: {
  readonly turnKey: number
  readonly cardId: ChatCardId
  readonly card: Card
  readonly items: readonly PantryItem[]
  /** The reply is still being written, so the card may still gain food. */
  readonly writing: boolean
  readonly undone: boolean
}) => {
  const { t, locale } = useI18n()
  const words = t.chatCards.photoPantry
  const { applyPantryPhoto } = useChatSession()
  const store = usePantryStore()
  const [draft, edit] = useReducer(photoReducer, card.proposal, (proposal) => draftOfProposal(locale, proposal))
  const [status, setStatus] = useState<Status>("idle")
  const view = photoView(draft, card.proposal, items)
  const editing = (index: number) => Option.exists(draft.editing, ({ line }) => line === index)
  const row = (group: PhotoGroup) => (one: PhotoRow) => (
    <FoodRow key={one.index} row={one} group={group} open={editing(one.index)} edit={edit} />
  )

  const apply = () => {
    if (status === "applying" || Option.isNone(view.request)) return
    const request = view.request.value
    setStatus("applying")
    // Taps still on their way on the Pantry's screen are written first.
    void store
      .settle()
      .then(() => applyPantryPhoto(turnKey, cardId, request))
      .then((outcome) => {
        if (outcome === "applied" || outcome === "stale") store.refresh()
        setStatus(outcome === "applied" ? "idle" : outcome)
      })
  }

  const problem = (): string | undefined => {
    switch (status) {
      case "idle":
      case "applying":
        return undefined
      case "stale":
        return words.stale
      case "superseded":
        return words.replaced
      case "missing":
        return words.missing
      case "full":
        return t.pantry.full
      case "failed":
        return words.failed
    }
  }
  const message = problem()

  return (
    // A wide card puts the choice and the button beside the list, where the button follows the reader.
    <div className="grid @4xl:grid-cols-[minmax(0,1fr)_17rem] @4xl:grid-rows-[auto_1fr] @4xl:gap-x-10">
      <div className="flex flex-col gap-1.5 pt-1 pb-2 @4xl:col-start-2 @4xl:row-start-1">
        <SegmentedControl
          label={words.meaning}
          className="dense:max-w-md @2xl:w-md @4xl:w-full"
          value={draft.meaning}
          options={PhotoMeaning.literals.map((value) => ({ value, label: words.meanings[value] }))}
          onChange={(meaning) => {
            edit({ _tag: "Meant", meaning })
          }}
        />
        <p className="text-footnote text-text-muted">{words.meaningHints[draft.meaning]}</p>
      </div>
      <div className="min-w-0 @4xl:col-start-1 @4xl:row-span-2 @4xl:row-start-1">
        {view.changed.length === 0 ? null : (
          <Group title={words.changed(view.changed.length)}>{view.changed.map(row("Changed"))}</Group>
        )}
        {view.fresh.length === 0 ? null : (
          <Group title={words.fresh(view.fresh.length)}>{view.fresh.map(row("New"))}</Group>
        )}
        {view.same.length === 0 ? null : (
          <Folded title={words.same(view.same.length)}>
            <ul>{view.same.map(row("Same"))}</ul>
          </Folded>
        )}
        {view.notSeen.length === 0 ? null : (
          <Folded title={words.notSeen(view.notSeen.length)}>
            <p className="pb-1 text-footnote text-text-muted">{words.notSeenHint}</p>
            <ul>
              {view.notSeen.map((item) => {
                const gone = draft.gone.has(item.id)
                return (
                  <Row
                    key={item.id}
                    name={item.name}
                    place={t.pantry.places[item.place]}
                    notes={[]}
                    figure={
                      <span className={cx("text-text-muted", gone && "line-through")}>
                        {stockText({ locale, t }, item.stock)}
                      </span>
                    }
                    tick={{
                      label: words.remove(item.name),
                      checked: gone,
                      onChange: (checked) => {
                        edit({ _tag: "Gone", itemId: item.id, gone: checked })
                      }
                    }}
                    // As wide as the button of the rows above, so the amounts stand in one column.
                    action={<span aria-hidden="true" className="w-11 dense:w-9" />}
                  />
                )
              })}
            </ul>
          </Folded>
        )}
      </div>
      <div className="flex flex-col gap-2 border-t border-border pt-3 @2xl:flex-row @2xl:items-center @2xl:gap-4 @4xl:sticky @4xl:top-18 @4xl:border-t-0 @4xl:pt-1 @4xl:col-start-2 @4xl:row-start-2 @4xl:flex-col @4xl:items-stretch @4xl:gap-2 @4xl:self-start">
        <Button
          size="lg"
          className="dense:self-start @2xl:shrink-0 @2xl:dense:self-center @4xl:dense:self-start"
          disabled={writing || status === "applying" || Option.isNone(view.request)}
          onClick={apply}
        >
          {status === "applying" ? words.applying : words.apply(view.count)}
        </Button>
        {message === undefined ? (
          <p role="status" className="text-footnote text-text-muted">
            {view.count === 0 ? words.nothing : undone ? words.undone : ""}
          </p>
        ) : (
          <p role="alert" className="text-footnote text-text">
            {message}
          </p>
        )}
      </div>
    </div>
  )
}

/** The card after its tap: what was written, and the Undo of it. */
const Written = ({
  turnKey,
  applied,
  write
}: {
  readonly turnKey: number
  readonly applied: Applied
  readonly write: Recorded | undefined
}) => {
  const { t, locale } = useI18n()
  const { undo } = useChatSession()
  const at = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(
    DateTime.toDateUtc(applied.at)
  )
  return (
    <PantryChanges
      corrected
      changes={applied.changes}
      summary={t.chatCards.photoPantry.appliedAt(at, applied.changes.length)}
      action={
        write === undefined ? null : (
          <button
            type="button"
            className={cx(actionStyle, "aria-disabled:opacity-40")}
            aria-disabled={write.undo._tag === "Pending"}
            onClick={() => {
              if (write.undo._tag !== "Pending") undo(turnKey, write.checkpointId)
            }}
          >
            <Icon icon={Undo2} size={16} />
            {t.undo.action}
          </button>
        )
      }
    >
      {write?.undo._tag === "Failed" ? (
        <p role="alert" className="text-footnote text-danger">
          {t.undo.failed[write.undo.reason]}
        </p>
      ) : null}
    </PantryChanges>
  )
}

/**
 * What photos of food would change in the Pantry. The chef only proposes: the comparison is made here
 * against the Pantry as it is, and nothing is written until the Member applies it.
 */
export const PhotoPantryCard = ({
  turnKey,
  cardId,
  card,
  write,
  writing
}: {
  readonly turnKey: number
  readonly cardId: ChatCardId
  readonly card: Card
  readonly write: Recorded | undefined
  readonly writing: boolean
}) => {
  const { t } = useI18n()
  const words = t.chatCards.photoPantry
  const { conversation } = useChatSession()
  const { state, refresh } = usePantryStore()
  const undone = write?.undo._tag === "Undone"
  const standing = Option.filter(card.applied, () => !undone)
  const replaced = !Option.contains(latestPhotoCard(conversation), cardId)
  const waits = Option.isNone(standing) && !replaced
  // The comparison is with the Pantry as it is now, whoever changed it last.
  useEffect(() => {
    if (waits) refresh()
  }, [waits, refresh])

  if (Option.isSome(standing)) return <Written turnKey={turnKey} applied={standing.value} write={write} />
  const { items } = state
  const body = (): ReactNode => {
    if (replaced) return <Nothing text={words.replaced} />
    switch (items._tag) {
      case "Loading":
        return <Nothing text={words.reading} />
      case "Failed":
        return (
          <div className="flex flex-col items-start gap-1">
            <p role="alert" className="text-callout text-text">
              {words.unread}
            </p>
            <button type="button" className={actionStyle} onClick={refresh}>
              {t.chat.retry}
            </button>
          </div>
        )
      case "Ready":
        return (
          <Review
            // A card the chef has since added to starts over.
            key={JSON.stringify(card.proposal)}
            turnKey={turnKey}
            cardId={cardId}
            card={card}
            items={items.value}
            writing={writing}
            undone={undone}
          />
        )
    }
  }
  return (
    <CardSection title={words.title} summary={words.count(card.proposal.foods.length)} className="max-w-[64rem]">
      {body()}
    </CardSection>
  )
}
