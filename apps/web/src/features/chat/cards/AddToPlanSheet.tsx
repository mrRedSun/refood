import { Meal, SlotWrite, type RecipeId, type Servings } from "@refood/domain"
import { Button, Sheet } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import { useCall } from "../../../api/useCall.ts"
import { withApi } from "../../../api/WebApi.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { SelectField } from "../../plan/Fields.tsx"
import { dayName, days } from "../../plan/format.ts"
import { addWeeks, dayOfWeek, isToday, weekOf } from "../../plan/week.ts"
import { useChangeNotice } from "../../undo/useChangeNotice.ts"

/** The Recipe to put on the week. */
export interface Planned {
  readonly recipeId: RecipeId
  readonly title: string
  readonly servings: Servings
}

type Saving = "idle" | "saving" | "failed"

const PlanForm = ({ planned, onDone }: { readonly planned: Planned; readonly onDone: () => void }) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cards
  const call = useCall()
  const announce = useChangeNotice()
  const [today] = useState(() => new Date())
  const [ahead, setAhead] = useState<"0" | "1">("0")
  const week = addWeeks(weekOf(today), Number(ahead))
  const [day, setDay] = useState(() => days.find((value) => isToday(weekOf(today), value, today)) ?? 0)
  const [meal, setMeal] = useState<Meal>("dinner")
  const [saving, setSaving] = useState<Saving>("idle")

  const add = () => {
    setSaving("saving")
    const write = SlotWrite.cases.Add.make({
      day,
      meal,
      recipeId: Option.some(planned.recipeId),
      servings: planned.servings
    })
    void call(withApi((api) => api.putSlots(week, write))).then((outcome) => {
      if (outcome._tag !== "Ok") {
        setSaving("failed")
        return
      }
      const name = dayName(locale, week, day)
      announce(words.added(planned.title, name), outcome.value.checkpointId, () => undefined)
      onDone()
    })
  }

  return (
    <div className="flex flex-col gap-4 pb-2">
      <SelectField
        label={words.week}
        value={ahead}
        options={[
          { value: "0", label: words.thisWeek },
          { value: "1", label: words.nextWeek }
        ]}
        onChange={setAhead}
      />
      <SelectField
        label={words.day}
        value={String(day)}
        options={days.map((value) => ({
          value: String(value),
          label: `${dayName(locale, week, value)}, ${String(dayOfWeek(week, value).getDate())}`
        }))}
        onChange={(value) => {
          setDay(days.find((option) => String(option) === value) ?? 0)
        }}
      />
      <SelectField
        label={t.plan.meal}
        value={meal}
        options={Meal.literals.map((value) => ({ value, label: t.plan.meals[value] }))}
        onChange={setMeal}
      />
      {saving === "failed" ? (
        <p role="alert" className="text-footnote text-danger">
          {words.addFailed}
        </p>
      ) : null}
      <Button disabled={saving === "saving"} onClick={add}>
        {words.add}
      </Button>
    </div>
  )
}

export const AddToPlanSheet = ({
  planned,
  onClose
}: {
  readonly planned: Option.Option<Planned>
  readonly onClose: () => void
}) => {
  const { t } = useI18n()
  return (
    <Sheet
      open={Option.isSome(planned)}
      onClose={onClose}
      title={Option.match(planned, {
        onNone: () => t.kitchen.cards.addToPlan,
        onSome: ({ title }) => t.kitchen.cards.planTitle(title)
      })}
      closeLabel={t.close}
    >
      {Option.match(planned, {
        onNone: () => null,
        onSome: (value) => <PlanForm planned={value} onDone={onClose} />
      })}
    </Sheet>
  )
}
