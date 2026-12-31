import { Meal, Servings, type MealSlot, type RecipeId } from "@refood/domain"
import { Button, Sheet } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import { SlotWrite, type RecipeSummary, type Week } from "../../api/planContract.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { SelectField, ServingsStepper } from "./Fields.tsx"
import { dayName, days } from "./format.ts"
import { RecipePicker } from "./RecipePicker.tsx"

/** The place a Member tapped: a slot that exists, or an empty meal of a day. */
export type Target =
  | { readonly _tag: "Empty"; readonly day: number; readonly meal: Meal }
  | { readonly _tag: "Filled"; readonly slot: MealSlot }

export interface SlotSheetProps {
  readonly week: Week
  readonly target: Target | undefined
  readonly recipes: readonly RecipeSummary[]
  readonly saving: boolean
  readonly onSave: (write: SlotWrite) => void
  readonly onClear: (slot: MealSlot) => void
  readonly onClose: () => void
}

const SlotForm = ({
  week,
  target,
  recipes,
  saving,
  onSave,
  onClear
}: Omit<SlotSheetProps, "target" | "onClose"> & { readonly target: Target }) => {
  const { t, locale } = useI18n()
  const filled = target._tag === "Filled" ? target.slot : undefined
  const [recipeId, setRecipeId] = useState<RecipeId | undefined>(
    filled === undefined ? undefined : Option.getOrUndefined(filled.recipeId)
  )
  const [servings, setServings] = useState<number>(filled?.servings ?? 2)
  const [day, setDay] = useState(String(target._tag === "Filled" ? target.slot.day : target.day))
  const [meal, setMeal] = useState<Meal>(target._tag === "Filled" ? target.slot.meal : target.meal)

  const save = () => {
    const fields = {
      day: Number(day),
      meal,
      recipeId: Option.fromUndefinedOr(recipeId),
      servings: Servings.make(servings)
    }
    onSave(
      filled === undefined
        ? SlotWrite.cases.Add.make(fields)
        : SlotWrite.cases.Update.make({ ...fields, slotId: filled.id, version: filled.version })
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <RecipePicker
        recipes={recipes}
        selected={recipeId}
        onSelect={(recipe) => {
          setRecipeId(recipe.id)
          if (filled === undefined) setServings(recipe.content.servings)
        }}
      />
      <ServingsStepper value={servings} onChange={setServings} />
      {filled === undefined ? null : (
        <div className="flex gap-3">
          <SelectField
            label={t.plan.day}
            value={day}
            options={days.map((value) => ({ value: String(value), label: dayName(locale, week, value) }))}
            onChange={setDay}
          />
          <SelectField
            label={t.plan.meal}
            value={meal}
            options={Meal.literals.map((value) => ({ value, label: t.plan.meals[value] }))}
            onChange={setMeal}
          />
        </div>
      )}
      <Button size="lg" fullWidth disabled={saving || recipeId === undefined} onClick={save}>
        {t.plan.save}
      </Button>
      {filled === undefined ? null : (
        <Button
          variant="danger"
          fullWidth
          disabled={saving}
          onClick={() => {
            onClear(filled)
          }}
        >
          {t.plan.clear}
        </Button>
      )}
    </div>
  )
}

/** Pick or change a slot's Recipe and servings, move it, or clear it. */
export const SlotSheet = ({ target, onClose, ...props }: SlotSheetProps) => {
  const { t, locale } = useI18n()
  const title =
    target === undefined
      ? ""
      : t.plan.slotTitle(
          t.plan.meals[target._tag === "Filled" ? target.slot.meal : target.meal],
          dayName(locale, props.week, target._tag === "Filled" ? target.slot.day : target.day)
        )
  return (
    <Sheet open={target !== undefined} onClose={onClose} title={title} closeLabel={t.close}>
      {target === undefined ? null : <SlotForm {...props} target={target} />}
    </Sheet>
  )
}
