import {
  type CartSyncResult,
  type ItemMatch,
  outageText,
  type ServiceCause,
  type ShoppingList,
  type ShoppingListItemId,
  type SilpoProductId
} from "@refood/domain"
import { Button, Icon, ListGroup, ListRow, RotateCcw, Sheet, ShoppingBasket, Skeleton, type Change } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import type { CartError, ProductCandidate } from "../../api/planApi.ts"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { useRemote } from "../../api/useRemote.ts"
import { calls, withApi } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import type { Dictionary } from "../../i18n/dictionary.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { formatNumber } from "../../i18n/plural.ts"
import { useMember } from "../../session/Session.tsx"
import { ConnectButton } from "../silpo/ConnectButton.tsx"
import { hasCart, silpoLink } from "../silpo/model.ts"
import { readyToUndo, type UndoState } from "../undo/undo.ts"
import { UndoableCard } from "../undo/UndoableCard.tsx"
import { useUndo } from "../undo/useUndo.ts"
import {
  cartLines,
  diffLines,
  estimatedTotal,
  matchedItems,
  type Choices,
  type Matched,
  type ShoppingEstimate
} from "./shopping.ts"

/** What stands between the Member and a filled cart. A `ServiceCause` is Silpo, or refood, failing. */
export type SilpoProblem = "notConnected" | "reauthorize" | "noActiveCart" | "failed" | ServiceCause

export const silpoProblem = (error: CartError | { readonly _tag: "UnexpectedFailure" }): SilpoProblem => {
  switch (error._tag) {
    case "SilpoCartRefused":
      return error.reason === "NotConnected"
        ? "notConnected"
        : error.reason === "ReauthorizationRequired"
          ? "reauthorize"
          : "noActiveCart"
    case "SilpoCartDown":
      return error.failure
    case "SignInRequired":
    case "HouseholdRequired":
    case "ShoppingListNotFound":
    case "ShoppingItemNotFound":
    case "RevisionConflict":
    case "ApiUnavailable":
    case "UnexpectedFailure":
      return "failed"
  }
}

interface Found {
  readonly matches: readonly ItemMatch[]
  readonly names: ReadonlyMap<ShoppingListItemId, string>
}

interface Applied {
  readonly result: CartSyncResult
  readonly undo: UndoState
}

const returnTo = "/plan?view=shopping"

/** A weighed product's price is per kilogram, written in the Member's language. */
const priced = (t: Dictionary, product: ProductCandidate): string =>
  t.shopping.price(product.price, product.weighted === true ? t.shopping.units.kg : product.unit)

/** Why there is no cart to fill, with the way to get one. */
const Connect = ({ again }: { readonly again: boolean }) => {
  const { t } = useI18n()
  return (
    <div role="status" className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4 shadow-card">
      <p className="text-headline text-text">{t.shopping.connectTitle}</p>
      <p className="text-callout text-text-muted">{again ? t.shopping.reconnectHint : t.shopping.connectHint}</p>
      <ConnectButton returnTo={returnTo} label={again ? t.silpo.reconnect : t.silpo.connect} />
    </div>
  )
}

const Problem = ({ problem }: { readonly problem: SilpoProblem }) => {
  const { locale, t } = useI18n()
  if (typeof problem !== "string") {
    return (
      <p role="alert" className="text-callout text-danger">
        {outageText("silpo", problem, locale)}
      </p>
    )
  }
  switch (problem) {
    case "notConnected":
    case "reauthorize":
      return <Connect again={problem === "reauthorize"} />
    case "noActiveCart":
      return (
        <p role="status" className="text-callout text-text-muted">
          {t.shopping.noActiveCart}
        </p>
      )
    case "failed":
      return (
        <p role="alert" className="text-callout text-danger">
          {t.shopping.saveFailed}
        </p>
      )
  }
}

const SwapSheet = ({
  entry,
  onPick,
  onClose
}: {
  readonly entry: Matched | undefined
  readonly onPick: (itemId: ShoppingListItemId, productId: SilpoProductId) => void
  readonly onClose: () => void
}) => {
  const { t } = useI18n()
  return (
    <Sheet
      open={entry !== undefined}
      onClose={onClose}
      title={entry === undefined ? "" : t.shopping.swapTitle(entry.item.name)}
      closeLabel={t.close}
    >
      {entry === undefined ? null : (
        <ListGroup>
          {entry.match.candidates.map((product) => (
            <ListRow
              key={product.productId}
              title={product.title}
              description={product.inStock ? priced(t, product) : t.shopping.outOfStock}
              {...(product.inStock
                ? {
                    onPress: () => {
                      onPick(entry.item.id, product.productId)
                    }
                  }
                : {})}
            />
          ))}
        </ListGroup>
      )}
    </Sheet>
  )
}

/** Live Silpo products for what is still to buy, and one tap to put them in the cart. */
const Cart = ({ list, busy }: { readonly list: ShoppingList; readonly busy: boolean }) => {
  const { t, locale } = useI18n()
  const run = useRun()
  const undoCheckpoint = useUndo()
  const { notify } = useNotices()
  // What Silpo answered, with the name each line had when it was asked about.
  const [found, setFound] = useState<Found | undefined>(undefined)
  const [choices, setChoices] = useState<Choices>(new Map())
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState<SilpoProblem | undefined>(undefined)
  const [applied, setApplied] = useState<Applied | undefined>(undefined)
  const [swapping, setSwapping] = useState<ShoppingListItemId | undefined>(undefined)

  /** The answers that still fit: a renamed line is asked about again. */
  const stillFitting = (answer: Found | undefined): readonly ItemMatch[] =>
    answer?.matches.filter((match) =>
      list.items.some((item) => item.id === match.itemId && answer.names.get(item.id) === item.name)
    ) ?? []
  const matches = stillFitting(found)
  const matched = matchedItems(list.items, matches, choices)
  const pendingItems = list.items.filter((item) => !item.checked)

  const find = async (): Promise<readonly ItemMatch[] | undefined> => {
    const outcome = outcomeOf(await run(withApi((api) => api.matchList(list.id))))
    if (outcome._tag === "Ok") {
      setFound({ matches: outcome.value, names: new Map(list.items.map((item) => [item.id, item.name])) })
      return outcome.value
    }
    if (outcome._tag === "Err") setProblem(silpoProblem(outcome.error))
    return undefined
  }

  const sync = async () => {
    // Asks Silpo only when some line has no answer yet.
    const known = pendingItems.every((item) => matches.some((match) => match.itemId === item.id))
      ? matches
      : await find()
    if (known === undefined) return
    const lines = cartLines(matchedItems(list.items, known, choices))
    if (lines.length === 0) {
      notify(t.shopping.nothingChosen)
      return
    }
    const outcome = outcomeOf(await run(withApi((api) => api.syncCart(list.id, list.version, lines))))
    if (outcome._tag === "Err") {
      setProblem(silpoProblem(outcome.error))
      return
    }
    if (outcome._tag !== "Ok") return
    setApplied({ result: outcome.value, undo: readyToUndo })
    notify(
      Option.isNone(outcome.value.checkpointId)
        ? t.shopping.nothingToAdd
        : t.shopping.synced(outcome.value.changed.filter((change) => change.to > change.from).length)
    )
  }

  const busyWith = (work: () => Promise<unknown>) => {
    setWorking(true)
    setProblem(undefined)
    void work().finally(() => {
      setWorking(false)
    })
  }

  const unchosenTitle = (match: ItemMatch): string => {
    if (match.notShopped === true) return t.shopping.notShopped
    if (match.candidates.length === 0) return t.shopping.notFound
    return match.unjudged === true ? t.shopping.choose : t.shopping.outOfStock
  }

  const description = ({ choice, item, substituted }: Matched): string => {
    if (choice._tag === "Unchosen") return item.name
    return [
      item.name,
      priced(t, choice.product),
      ...(substituted ? [t.shopping.substituted] : []),
      ...(choice._tag === "CountedWith" ? [t.shopping.countedWith(choice.name)] : [])
    ].join(" · ")
  }

  /** A cart quantity: kilograms of a weighed product, else a bare count. */
  const quantity = (count: number, weighed: boolean): string =>
    weighed ? `${formatNumber(locale, count)}\u00a0${t.shopping.units.kg}` : formatNumber(locale, count)
  /** How much of a product a line or an added product stands for. */
  const taken = (count: number, weighed: boolean): string =>
    weighed ? quantity(count, weighed) : `× ${quantity(count, weighed)}`

  const changes = (result: CartSyncResult): readonly Change[] =>
    diffLines(result.changed, found?.matches ?? []).map((line): Change => {
      const name = Option.match(line.product, {
        onNone: () => t.shopping.unnamedProduct,
        onSome: (product) => `${product.title} · ${priced(t, product)}`
      })
      const weighed = Option.exists(line.product, (product) => product.weighted === true)
      return {
        kind: line.from === 0 ? "added" : line.to === 0 ? "removed" : "changed",
        text:
          line.from === 0
            ? `${name} · ${taken(line.to, weighed)}`
            : `${name} · ${t.shopping.quantityChange(quantity(line.from, weighed), quantity(line.to, weighed))}`
      }
    })

  const undo = (result: CartSyncResult) => {
    Option.map(result.checkpointId, (checkpointId) =>
      undoCheckpoint(checkpointId, (state) => {
        setApplied((current) => (current?.result === result ? { result, undo: state } : current))
      })
    )
  }

  return (
    <>
      {problem === undefined ? null : <Problem problem={problem} />}
      {matched.length === 0 ? null : (
        <>
          {matches.some((match) => match.slotPassed === true) ? (
            <p role="status" className="px-1 text-callout text-text-muted">
              {t.shopping.slotPassed}
            </p>
          ) : null}
          <ListGroup>
            {matched.map((entry) => (
              <ListRow
                key={entry.item.id}
                title={entry.choice._tag === "Unchosen" ? unchosenTitle(entry.match) : entry.choice.product.title}
                description={description(entry)}
                {...(entry.match.candidates.length === 0
                  ? {}
                  : {
                      trailing: (
                        <Button
                          variant="ghost"
                          icon={RotateCcw}
                          aria-label={t.shopping.swap(entry.item.name)}
                          onClick={() => {
                            setSwapping(entry.item.id)
                          }}
                        >
                          {entry.choice._tag === "Counted" ? (
                            <span aria-hidden="true">
                              {taken(entry.choice.quantity, entry.choice.product.weighted === true)}
                            </span>
                          ) : null}
                        </Button>
                      )
                    })}
              />
            ))}
          </ListGroup>
          <Total estimate={estimatedTotal(matched)} />
        </>
      )}
      <Button
        size="lg"
        fullWidth
        icon={ShoppingBasket}
        disabled={working || busy || pendingItems.length === 0}
        aria-busy={working}
        onClick={() => {
          busyWith(sync)
        }}
      >
        {t.shopping.sync}
      </Button>
      {matches.length === 0 ? (
        <Button
          variant="secondary"
          fullWidth
          disabled={working || pendingItems.length === 0}
          onClick={() => {
            busyWith(find)
          }}
        >
          {t.shopping.find}
        </Button>
      ) : null}
      {working ? (
        <p role="status" className="text-center text-footnote text-text-muted">
          {t.shopping.working}
        </p>
      ) : null}
      {applied === undefined || Option.isNone(applied.result.checkpointId) ? null : (
        <UndoableCard
          title={t.shopping.synced(applied.result.changed.filter((change) => change.to > change.from).length)}
          changes={changes(applied.result)}
          state={applied.undo}
          onUndo={() => {
            undo(applied.result)
          }}
        />
      )}
      {applied !== undefined && applied.result.notApplied.length > 0 ? (
        <p role="alert" className="text-footnote text-danger">
          {t.shopping.notApplied(applied.result.notApplied.length)}
        </p>
      ) : null}
      {applied !== undefined && !applied.result.verified ? (
        <p role="alert" className="text-footnote text-danger">
          {t.shopping.unverified}
        </p>
      ) : null}
      <a
        href="https://silpo.ua/"
        target="_blank"
        rel="noreferrer"
        className="flex min-h-11 items-center justify-center gap-2 text-callout font-semibold text-accent"
      >
        <Icon icon={ShoppingBasket} size={16} />
        {t.shopping.openSilpo}
      </a>
      <p className="text-center text-footnote text-text-muted">{t.shopping.orderHint}</p>
      <SwapSheet
        entry={matched.find((entry) => entry.item.id === swapping)}
        onClose={() => {
          setSwapping(undefined)
        }}
        onPick={(itemId, productId) => {
          setChoices((current) => new Map(current).set(itemId, productId))
          setSwapping(undefined)
        }}
      />
    </>
  )
}

/** The sum of the chosen products, and how many it leaves out for want of a price. */
const Total = ({ estimate }: { readonly estimate: ShoppingEstimate }) => {
  const { t } = useI18n()
  if (estimate.uah === 0 && estimate.unpriced === 0) return null
  return (
    <div className="flex flex-col gap-0.5 px-1">
      {estimate.uah === 0 ? null : (
        <p className="text-callout font-semibold tabular-nums text-text">{t.shopping.total(estimate.uah)}</p>
      )}
      {estimate.unpriced === 0 ? null : (
        <p className="text-footnote text-text-muted">{t.shopping.unpriced(estimate.unpriced)}</p>
      )}
    </div>
  )
}

/** The Silpo part of the shopping list: the cart when there is one to fill, else what it takes. */
export const SilpoPanel = (props: { readonly list: ShoppingList; readonly busy: boolean }) => {
  const { t } = useI18n()
  const member = useMember()
  const { state, reload } = useRemote(calls.silpoStatus)

  const body = () => {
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
            <p className="text-callout text-danger">{t.silpo.statusFailed}</p>
            <Button variant="secondary" icon={RotateCcw} onClick={reload}>
              {t.tryAgain}
            </Button>
          </div>
        )
      case "Ready": {
        // The signed-in gate is above this screen.
        if (member === undefined) return null
        const link = silpoLink(state.value, member.id)
        if (link._tag === "NotConfigured") {
          return <p className="text-callout text-text-muted">{t.silpo.notConfigured}</p>
        }
        return hasCart(link) ? <Cart {...props} /> : <Connect again={link._tag === "Reauthorize"} />
      }
    }
  }

  return (
    <section aria-label={t.shopping.silpo} className="flex flex-col gap-3 px-4">
      <h2 className="px-4 text-footnote font-medium text-text-muted">{t.shopping.silpo}</h2>
      {body()}
    </section>
  )
}
