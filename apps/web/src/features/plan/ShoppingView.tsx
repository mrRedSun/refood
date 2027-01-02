import {
  type Amount,
  isBought,
  type ShoppingList,
  type ShoppingListItem,
  type ShoppingListItemId
} from "@refood/domain"
import {
  Button,
  CheckRow,
  CloudOff,
  IconButton,
  ListGroup,
  PenLine,
  Plus,
  Refrigerator,
  RotateCcw,
  ShoppingBasket,
  Skeleton,
  TextField
} from "@refood/ui"
import { Option } from "effect"
import { useEffect, useState } from "react"
import type { Week } from "../../api/planApi.ts"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { withApi } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { EmptyState } from "../../components/EmptyState.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { formatNumber } from "../../i18n/plural.ts"
import { useChangeNotice } from "../undo/useChangeNotice.ts"
import { BoughtSheet } from "./BoughtSheet.tsx"
import { ItemSheet } from "./ItemSheet.tsx"
import { type LineHint, lineHint, withPendingTicks } from "./model/shopping.ts"
import { useShoppingStore } from "./ShoppingListStore.tsx"
import { SilpoPanel } from "./SilpoPanel.tsx"
import { useShoppingList } from "./useShoppingList.ts"

/** Builds or refreshes the list from the week shown. */
const useGenerate = (week: Week, replace: (list: ShoppingList) => void, reload: () => void) => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const changed = useChangeNotice()
  const [generating, setGenerating] = useState(false)
  const generate = () => {
    setGenerating(true)
    void run(withApi((api) => api.generateList(week))).then((exit) => {
      setGenerating(false)
      const outcome = outcomeOf(exit)
      if (outcome._tag === "Ok") {
        const { list, missingRecipes, checkpointId } = outcome.value
        replace(list)
        changed(
          missingRecipes.length === 0 ? t.shopping.generated : t.shopping.missingRecipes(missingRecipes.length),
          checkpointId,
          reload
        )
        return
      }
      const empty = outcome._tag === "Err" && outcome.error._tag === "PlanNotFound"
      notify(empty ? t.shopping.nothingPlanned : t.shopping.saveFailed)
    })
  }
  return { generate, generating }
}

interface BoardProps {
  readonly week: Week
  readonly list: ShoppingList
  readonly replace: (list: ShoppingList) => void
  readonly reload: () => void
}

const Board = ({ week, list, replace, reload }: BoardProps) => {
  const { t, locale } = useI18n()
  const { write, tick, accept, pending, saving } = useShoppingList()
  const changed = useChangeNotice()
  const { generate, generating } = useGenerate(week, replace, reload)
  const [name, setName] = useState("")
  const [editing, setEditing] = useState<ShoppingListItemId | undefined>(undefined)
  const [reviewing, setReviewing] = useState(false)
  const items = withPendingTicks(list.items, pending)

  const written = ({ quantity, unit }: Amount): string => `${formatNumber(locale, quantity)} ${t.shopping.units[unit]}`

  /** The amount to buy with the line's one hint. A hint that can be taken is a button of its own. */
  const description = (item: ShoppingListItem, hint: LineHint): string | undefined => {
    const amount = Option.getOrUndefined(Option.map(item.amount, written))
    const said =
      hint._tag === "InPantry"
        ? t.shopping.inPantry
        : hint._tag === "AtHome"
          ? t.shopping.atHome
          : hint._tag === "Part"
            ? hint.same
              ? t.shopping.sameAtHome
              : t.shopping.partAtHome(written(hint.atHome))
            : undefined
    const parts = [amount, said].filter((part) => part !== undefined)
    return parts.length === 0 ? undefined : parts.join(" · ")
  }

  const save = (message: string, call: Parameters<typeof write>[0]) => {
    void write(call).then((checkpointId) => {
      if (checkpointId !== undefined) changed(message, checkpointId, reload)
    })
  }

  const add = () => {
    const trimmed = name.trim()
    if (trimmed === "") return
    setName("")
    save(t.shopping.added, (api, current) =>
      api.addItem(current.id, { version: current.version, name: trimmed, amount: null })
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <ListGroup heading={t.shopping.list} className="px-4">
          {items.map((item) => {
            const hint = lineHint(item)
            const line = description(item, hint)
            return (
              <div key={item.id} className="flex items-center gap-1 pr-2">
                <div className="min-w-0 flex-1">
                  <CheckRow
                    // The hint under it ends the line, so the row keeps no room of its own below.
                    {...(hint._tag === "Maybe" ? { className: "!min-h-0 !pb-0" } : {})}
                    title={item.name}
                    {...(line === undefined ? {} : { description: line })}
                    checked={item.checked}
                    onChange={(checked) => {
                      tick(item.id, checked)
                    }}
                  />
                  {hint._tag === "Maybe" ? (
                    <button
                      type="button"
                      // Indented to the line's words, and tall enough for a finger.
                      className="flex min-h-11 w-full cursor-pointer items-start pr-2 pb-2 pl-13 text-left text-footnote text-text-muted dense:min-h-8 dense:pb-1.5 dense:pl-11.5"
                      onClick={() => {
                        accept(item.id)
                      }}
                    >
                      <span>
                        {t.shopping.maybeAtHome(
                          Option.match(hint.amount, {
                            onNone: () => hint.name,
                            onSome: (amount) => `${hint.name}, ${written(amount)}`
                          })
                        )}{" "}
                        <span className="font-semibold text-accent">{t.shopping.useIt}</span>
                      </span>
                    </button>
                  ) : null}
                </div>
                <IconButton
                  icon={PenLine}
                  label={t.shopping.edit(item.name)}
                  onClick={() => {
                    setEditing(item.id)
                  }}
                />
              </div>
            )
          })}
        </ListGroup>
        <p className="px-8 text-footnote text-text-muted">{t.shopping.listHint}</p>
        <form
          className="flex items-end gap-2 px-4"
          onSubmit={(event) => {
            event.preventDefault()
            add()
          }}
        >
          <TextField
            className="min-w-0 flex-1"
            label={t.shopping.add}
            labelVisible={false}
            placeholder={t.shopping.add}
            maxLength={200}
            value={name}
            onValueChange={setName}
          />
          <IconButton type="submit" icon={Plus} variant="filled" label={t.shopping.add} disabled={name.trim() === ""} />
        </form>
        {items.some(isBought) ? (
          <Button
            variant="secondary"
            icon={Refrigerator}
            className="mx-4"
            disabled={saving}
            onClick={() => {
              setReviewing(true)
            }}
          >
            {t.shopping.addBought}
          </Button>
        ) : null}
        <Button variant="ghost" icon={RotateCcw} disabled={generating || saving} onClick={generate}>
          {t.shopping.regenerate}
        </Button>
      </div>
      <SilpoPanel list={{ ...list, items }} busy={saving} />
      <BoughtSheet
        open={reviewing}
        items={items}
        onClose={() => {
          setReviewing(false)
        }}
        onAdd={(lines) => {
          setReviewing(false)
          save(t.shopping.addedToPantry, (api, current) =>
            api.addBought(current.id, { version: current.version, lines })
          )
        }}
      />
      <ItemSheet
        item={items.find((item) => item.id === editing)}
        saving={saving}
        onClose={() => {
          setEditing(undefined)
        }}
        onSave={(edit) => {
          const id = editing
          setEditing(undefined)
          if (id !== undefined) {
            save(t.shopping.saved, (api, current) =>
              api.patchItem(current.id, id, { version: current.version, ...edit })
            )
          }
        }}
        onRemove={() => {
          const id = editing
          setEditing(undefined)
          if (id !== undefined) {
            save(t.shopping.removed, (api, current) => api.removeItem(current.id, id, current.version))
          }
        }}
      />
    </div>
  )
}

export const ShoppingView = ({ week }: { readonly week: Week }) => {
  const { t } = useI18n()
  const { state, refresh: reload, show: replace } = useShoppingStore()
  useEffect(reload, [reload])
  const { generate, generating } = useGenerate(week, replace, reload)

  switch (state._tag) {
    case "Loading":
      return (
        <div role="status" aria-label={t.loading} className="flex flex-col gap-3 px-4">
          <Skeleton className="h-14 w-full rounded-lg" />
          <Skeleton className="h-14 w-full rounded-lg" />
        </div>
      )
    case "Failed": {
      const homeless = state.error._tag === "HouseholdRequired"
      return (
        <EmptyState
          icon={CloudOff}
          title={homeless ? t.plan.householdNeeded : t.plan.loadFailed}
          hint={homeless ? t.shopping.emptyHint : t.signIn.failedHint}
          action={
            <Button variant="secondary" icon={RotateCcw} onClick={reload}>
              {t.tryAgain}
            </Button>
          }
        />
      )
    }
    case "Ready":
      return Option.match(state.value, {
        onNone: () => (
          <EmptyState
            icon={ShoppingBasket}
            title={t.shopping.emptyTitle}
            hint={t.shopping.emptyHint}
            action={
              <Button disabled={generating} onClick={generate}>
                {t.shopping.generate}
              </Button>
            }
          />
        ),
        onSome: (list) => <Board key={list.id} week={week} list={list} replace={replace} reload={reload} />
      })
  }
}
