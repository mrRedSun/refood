import type { ShoppingList, ShoppingListItem, ShoppingListItemId } from "@refood/domain"
import {
  Button,
  CheckRow,
  CloudOff,
  IconButton,
  ListGroup,
  PenLine,
  Plus,
  RotateCcw,
  ShoppingBasket,
  Skeleton,
  TextField
} from "@refood/ui"
import { Option } from "effect"
import { useCallback, useState } from "react"
import type { Week } from "../../api/planApi.ts"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { useRemote } from "../../api/useRemote.ts"
import { calls, withApi } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { EmptyState } from "../../components/EmptyState.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { formatNumber } from "../../i18n/plural.ts"
import { useChangeNotice } from "../undo/useChangeNotice.ts"
import { ItemSheet } from "./ItemSheet.tsx"
import { withPendingTicks } from "./shopping.ts"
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
  const { write, tick, pending, saving } = useShoppingList(list, replace, reload)
  const changed = useChangeNotice()
  const { generate, generating } = useGenerate(week, replace, reload)
  const [name, setName] = useState("")
  const [editing, setEditing] = useState<ShoppingListItemId | undefined>(undefined)
  const items = withPendingTicks(list.items, pending)

  const amountOf = (item: ShoppingListItem): string | undefined =>
    Option.getOrUndefined(
      Option.map(item.amount, ({ quantity, unit }) => `${formatNumber(locale, quantity)} ${t.shopping.units[unit]}`)
    )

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
    <div className="flex flex-col gap-6 lg:grid lg:grid-cols-2 lg:items-start">
      <div className="flex flex-col gap-2">
        <ListGroup heading={t.shopping.list} className="px-4">
          {items.map((item) => {
            const amount = amountOf(item)
            return (
              <div key={item.id} className="flex items-center gap-1 pr-2">
                <CheckRow
                  className="min-w-0 flex-1"
                  title={item.name}
                  {...(amount === undefined ? {} : { description: amount })}
                  checked={item.checked}
                  onChange={(checked) => {
                    tick(item.id, checked)
                  }}
                />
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
        <Button variant="ghost" icon={RotateCcw} disabled={generating || saving} onClick={generate}>
          {t.shopping.regenerate}
        </Button>
      </div>
      <SilpoPanel list={{ ...list, items }} busy={saving} />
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
  const current = useRemote(calls.currentList)
  const { replace: replaceRemote, reload } = current
  const replace = useCallback(
    (list: ShoppingList) => {
      replaceRemote(Option.some(list))
    },
    [replaceRemote]
  )
  const { generate, generating } = useGenerate(week, replace, reload)

  switch (current.state._tag) {
    case "Loading":
      return (
        <div role="status" aria-label={t.loading} className="flex flex-col gap-3 px-4">
          <Skeleton className="h-14 w-full rounded-lg" />
          <Skeleton className="h-14 w-full rounded-lg" />
        </div>
      )
    case "Failed": {
      const homeless = current.state.error._tag === "HouseholdRequired"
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
      return Option.match(current.state.value, {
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
