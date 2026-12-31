import { Meal, Servings, type RecipeId } from "@refood/domain"
import { Button, Chip, Sheet } from "@refood/ui"
import { useState } from "react"
import { SlotWrite, type RecipeSummary, type Week } from "../../api/planContract.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { SelectField, ServingsStepper } from "./Fields.tsx"
import { dayName, days } from "./format.ts"
import { RecipePicker } from "./RecipePicker.tsx"

interface BatchProps {
  readonly week: Week
  readonly recipes: readonly RecipeSummary[]
  readonly saving: boolean
  readonly onSave: (write: SlotWrite) => void
}

const BatchForm = ({ week, recipes, saving, onSave }: BatchProps) => {
  const { t, locale } = useI18n()
  const [recipeId, setRecipeId] = useState<RecipeId | undefined>(undefined)
  const [meal, setMeal] = useState<Meal>("lunch")
  const [chosen, setChosen] = useState<readonly number[]>([])
  const [servings, setServings] = useState(2)
  return (
    <div className="flex flex-col gap-4">
      <RecipePicker
        recipes={recipes}
        selected={recipeId}
        onSelect={(recipe) => {
          setRecipeId(recipe.id)
        }}
      />
      <SelectField
        label={t.plan.meal}
        value={meal}
        options={Meal.literals.map((value) => ({ value, label: t.plan.meals[value] }))}
        onChange={setMeal}
      />
      <div role="group" aria-label={t.plan.batchDays} className="flex flex-wrap gap-2">
        {days.map((day) => (
          <Chip
            key={day}
            label={dayName(locale, week, day)}
            selected={chosen.includes(day)}
            onToggle={(selected) => {
              setChosen(selected ? [...chosen, day].sort((a, b) => a - b) : chosen.filter((other) => other !== day))
            }}
          />
        ))}
      </div>
      <ServingsStepper value={servings} onChange={setServings} />
      <Button
        size="lg"
        fullWidth
        disabled={saving || recipeId === undefined || chosen.length < 2}
        onClick={() => {
          if (recipeId === undefined) return
          onSave(
            SlotWrite.cases.Batch.make({
              recipeId,
              portions: chosen.map((day) => ({ day, meal, servings: Servings.make(servings) }))
            })
          )
        }}
      >
        {t.plan.save}
      </Button>
    </div>
  )
}

/** Cook once: one Recipe portioned into the same meal of several days. */
export const BatchSheet = ({ open, onClose, ...props }: BatchProps & { open: boolean; onClose: () => void }) => {
  const { t } = useI18n()
  return (
    <Sheet open={open} onClose={onClose} title={t.plan.batchAdd} closeLabel={t.close}>
      <BatchForm {...props} />
    </Sheet>
  )
}
