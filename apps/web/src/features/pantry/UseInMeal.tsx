import { pantryScaled, type PantryAmount, type MealSlotId, type PantryItem } from "@refood/domain"
import { Button, CheckRow, TextField } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { withApi } from "../../api/WebApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChangeNotice } from "../undo/useChangeNotice.ts"
import { mealName } from "./HomeMadeDetail.tsx"
import { typedAmount, typedQuantity, type FormUnit } from "./model/form.ts"
import { freeFor, openMeals, setAsideFor, type PlannedMeal } from "./model/homeMade.ts"
import type { PantryView } from "./usePantryView.ts"

type Status =
  { readonly _tag: "Editing" } | { readonly _tag: "Saving" } | { readonly _tag: "Refused"; readonly message: string }

const editing: Status = { _tag: "Editing" }

/** Puts food made at home into a planned meal: which meal, how much, and whether that is all of it. */
export const UseInMeal = ({ item, view }: { readonly item: PantryItem; readonly view: PantryView }) => {
  const { t, locale } = useI18n()
  const words = t.pantry.home
  const run = useRun()
  const changed = useChangeNotice()
  const all = Option.getOrElse(view.meals.meals, () => [])
  const open = openMeals(all, new Date())
  const [chosen, setChosen] = useState<MealSlotId | undefined>(undefined)
  const meal = open.find(({ slot }) => slot.id === chosen)
  const unit: FormUnit = item.stock._tag === "Measured" ? pantryScaled(item.stock.amount).unit : "piece"
  /** What was typed; none follows what is free for the meal chosen. */
  const [typed, setTyped] = useState<string | undefined>(undefined)
  const [reheatOnly, setReheatOnly] = useState(false)
  const [status, setStatus] = useState<Status>(editing)

  const free = meal === undefined ? Option.none<PantryAmount>() : freeFor(item, all, meal.slot)
  const quantity =
    typed ??
    Option.match(free, {
      onNone: () => "",
      onSome: (amount) => typedQuantity(locale, pantryScaled(amount).quantity)
    })

  if (open.length === 0) return <p className="text-body text-text">{words.noMeals}</p>

  const save = ({ weekStart, slot }: PlannedMeal) => {
    const amount = typedAmount(quantity, unit)
    if (Option.isNone(amount)) {
      setStatus({ _tag: "Refused", message: t.pantry.amountInvalid })
      return
    }
    setStatus({ _tag: "Saving" })
    const progress = setAsideFor(item, slot, amount.value, reheatOnly)
    void run(withApi((api) => api.markSlot(weekStart, slot.id, { version: slot.version, ...progress }))).then(
      (exit) => {
        const outcome = outcomeOf(exit)
        const again = () => {
          view.store.refresh()
          view.meals.reload()
        }
        again()
        if (outcome._tag === "Ok") {
          changed(words.setAside, outcome.value.checkpointId, again)
          view.detail(item)
          return
        }
        const tag = outcome._tag === "Err" ? outcome.error._tag : undefined
        setStatus({
          _tag: "Refused",
          message:
            tag === "PantryAmountNotFree"
              ? t.plan.notFree
              : tag === "RevisionConflict"
                ? t.plan.conflict
                : t.plan.saveFailed
        })
      }
    )
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (meal !== undefined) save(meal)
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-footnote font-medium text-text-muted">{words.whichMeal}</legend>
        {open.map((candidate) => (
          <label
            key={candidate.slot.id}
            className="flex min-h-12 cursor-pointer items-center gap-3 rounded-control border border-border bg-surface px-4 py-2 has-checked:border-accent has-checked:bg-accent-soft dense:min-h-10 dense:px-3"
          >
            <input
              type="radio"
              name="meal"
              checked={candidate.slot.id === chosen}
              onChange={() => {
                setChosen(candidate.slot.id)
                setTyped(undefined)
                setStatus(editing)
              }}
              className="size-5 shrink-0 accent-accent"
            />
            <span className="flex min-w-0 flex-col">
              <span className="text-body break-words text-text">{candidate.dish}</span>
              <span className="text-footnote text-text-muted">{mealName({ locale, t }, candidate)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <TextField
        label={words.amountIn(t.shopping.units[unit])}
        inputMode="decimal"
        autoComplete="off"
        value={quantity}
        onValueChange={(next) => {
          setTyped(next)
          setStatus(editing)
        }}
      />
      <CheckRow title={words.reheatOnly} strike={false} checked={reheatOnly} onChange={setReheatOnly} />
      {status._tag === "Refused" ? (
        <p role="alert" className="text-footnote text-text">
          {status.message}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 dense:flex-row">
        <Button
          type="submit"
          size="lg"
          fullWidth
          disabled={meal === undefined || status._tag === "Saving" || !view.online}
        >
          {status._tag === "Saving" ? t.pantry.saving : t.pantry.save}
        </Button>
        <Button
          variant="ghost"
          size="lg"
          onClick={() => {
            view.detail(item)
          }}
        >
          {words.back}
        </Button>
      </div>
    </form>
  )
}
