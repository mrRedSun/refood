import type { RecipeContent, Unit } from "@refood/domain"
import { Button, IconButton, Plus, SegmentedControl, TextField, X } from "@refood/ui"
import { Option } from "effect"
import { useRef, useState } from "react"
import { useI18n, languageNames, languageOrder } from "../../../i18n/I18n.tsx"
import type { Dictionary } from "../../../i18n/dictionary.ts"
import {
  changeLine,
  emptyIngredient,
  emptyStep,
  parseDraft,
  type DraftProblem,
  type RecipeDraft
} from "../model/draft.ts"
import { More, RecipeDetailFields, IngredientDetailFields, StepDetailFields } from "./editorDetails.tsx"
import { IngredientAmount, Problem } from "./shared.tsx"

const units: readonly Unit[] = ["g", "kg", "ml", "l", "tsp", "tbsp", "cup", "glass", "piece"]

const unitName = (t: Dictionary, unit: Unit): string => {
  const words = t.kitchen.units
  switch (unit) {
    case "g":
    case "kg":
    case "ml":
    case "l":
    case "tsp":
    case "tbsp":
      return words[unit]
    case "cup":
    case "glass":
    case "piece":
      return words[unit](1)
  }
}

const problemText = (t: Dictionary, problem: DraftProblem): string => {
  const words = t.kitchen.editor
  switch (problem._tag) {
    case "Title":
      return words.errorTitle
    case "Servings":
      return words.errorServings
    case "IngredientName":
      return words.errorName(problem.position)
    case "Amount":
      return words.errorAmount(problem.position)
    case "StepText":
      return words.errorStep(problem.position)
    case "Timer":
      return words.errorTimer(problem.position)
    case "Minutes":
      return words.errorMinutes
    case "Oven":
      return words.errorOven(problem.position)
    case "UseAmount":
      return words.errorUseAmount(problem.position)
    case "TooLong":
      return words.errorTooLong
  }
}

export interface RecipeEditorProps {
  readonly initial: RecipeDraft
  readonly saving: boolean
  readonly onSave: (content: RecipeContent) => void
}

/** The manual editor, for a new Recipe or a new revision of one. It edits the canonical language. */
export const RecipeEditor = ({ initial, saving, onSave }: RecipeEditorProps) => {
  const { t } = useI18n()
  const words = t.kitchen.editor
  const [draft, setDraft] = useState(initial)
  const [problem, setProblem] = useState<Option.Option<DraftProblem>>(Option.none())
  const nextKey = useRef(initial.ingredients.length + initial.steps.length + 2)
  const freshKey = () => {
    nextKey.current += 1
    return nextKey.current
  }
  const patch = (change: Partial<RecipeDraft>) => {
    setDraft((current) => ({ ...current, ...change }))
    setProblem(Option.none())
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4 pt-1"
      onSubmit={(event) => {
        event.preventDefault()
        const parsed = parseDraft(draft)
        if (parsed._tag === "Invalid") setProblem(Option.some(parsed.problem))
        else onSave(parsed.content)
      }}
    >
      <TextField
        label={words.title}
        value={draft.title}
        onValueChange={(title) => {
          patch({ title })
        }}
      />
      <div className="flex flex-col gap-1.5">
        <span className="text-footnote font-medium text-text-muted">{words.language}</span>
        <SegmentedControl
          label={words.language}
          value={draft.locale}
          options={languageOrder.map((value) => ({ value, label: languageNames[value] }))}
          onChange={(locale) => {
            patch({ locale })
          }}
        />
      </div>
      <TextField
        label={words.servings}
        inputMode="numeric"
        value={draft.servings}
        onValueChange={(servings) => {
          patch({ servings })
        }}
      />

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-headline text-text">{words.ingredients}</legend>
        {draft.ingredients.map((line, index) => {
          const position = index + 1
          const set = (change: Partial<typeof line>) => {
            setDraft((current) => changeLine(current, line.key, change))
            setProblem(Option.none())
          }
          return (
            <div key={line.key} className="flex flex-col gap-2 border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <TextField
                  className="flex-1"
                  labelVisible={false}
                  label={words.ingredientName(position)}
                  placeholder={words.ingredientName(position)}
                  value={line.name}
                  onValueChange={(name) => {
                    set({ name })
                  }}
                />
                <IconButton
                  icon={X}
                  label={words.removeIngredient(position)}
                  onClick={() => {
                    patch({ ingredients: draft.ingredients.filter((l) => l.key !== line.key) })
                  }}
                />
              </div>
              <div className="flex items-center gap-2">
                <TextField
                  className="flex-1"
                  labelVisible={false}
                  label={words.amount(position)}
                  placeholder={words.amount(position)}
                  inputMode="decimal"
                  value={line.quantity}
                  onValueChange={(quantity) => {
                    set({ quantity })
                  }}
                />
                <select
                  aria-label={words.unit(position)}
                  className="h-12 rounded-md bg-surface-muted px-3 text-body text-text"
                  value={line.unit}
                  onChange={(event) => {
                    set({ unit: units.find((unit) => unit === event.target.value) ?? "" })
                  }}
                >
                  <option value="">{words.noUnit}</option>
                  {units.map((unit) => (
                    <option key={unit} value={unit}>
                      {unitName(t, unit)}
                    </option>
                  ))}
                </select>
              </div>
              {Option.match(
                Option.filter(line.original, (original) => Option.isSome(original.confidence)),
                {
                  onNone: () => null,
                  onSome: (original) => <IngredientAmount ingredient={original} />
                }
              )}
              <More label={words.moreIngredient(position)}>
                <IngredientDetailFields line={line} position={position} onChange={set} />
              </More>
            </div>
          )
        })}
        <Button
          variant="secondary"
          icon={Plus}
          onClick={() => {
            patch({ ingredients: [...draft.ingredients, emptyIngredient(freshKey())] })
          }}
        >
          {words.addIngredient}
        </Button>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-headline text-text">{words.steps}</legend>
        {draft.steps.map((step, index) => {
          const position = index + 1
          const set = (change: Partial<typeof step>) => {
            patch({ steps: draft.steps.map((s) => (s.key === step.key ? { ...s, ...change } : s)) })
          }
          return (
            <div key={step.key} className="flex flex-col gap-2 border-b border-border pb-3">
              <textarea
                aria-label={words.step(position)}
                placeholder={words.step(position)}
                rows={3}
                className="w-full rounded-md bg-surface-muted px-4 py-3 text-body text-text placeholder:text-text-muted"
                value={step.text}
                onChange={(event) => {
                  set({ text: event.target.value })
                }}
              />
              <div className="flex items-center gap-2">
                <TextField
                  className="flex-1"
                  labelVisible={false}
                  label={words.timer(position)}
                  placeholder={words.timer(position)}
                  inputMode="numeric"
                  value={step.minutes}
                  onValueChange={(minutes) => {
                    set({ minutes })
                  }}
                />
                <IconButton
                  icon={X}
                  label={words.removeStep(position)}
                  onClick={() => {
                    patch({ steps: draft.steps.filter((s) => s.key !== step.key) })
                  }}
                />
              </div>
              <More label={words.moreStep(position)}>
                <StepDetailFields step={step} position={position} lines={draft.ingredients} onChange={set} />
              </More>
            </div>
          )
        })}
        <Button
          variant="secondary"
          icon={Plus}
          onClick={() => {
            patch({ steps: [...draft.steps, emptyStep(freshKey())] })
          }}
        >
          {words.addStep}
        </Button>
      </fieldset>

      <More label={words.moreRecipe}>
        <RecipeDetailFields draft={draft} onChange={patch} />
      </More>

      {Option.match(problem, { onNone: () => null, onSome: (p) => <Problem text={problemText(t, p)} /> })}
      <Button type="submit" size="lg" fullWidth disabled={saving}>
        {words.save}
      </Button>
    </form>
  )
}
