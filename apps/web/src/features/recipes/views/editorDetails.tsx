import { ChevronRight, Icon, TextField } from "@refood/ui"
import { useId, type ReactNode } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { HobLevel, IngredientDraft, RecipeDraft, StepDraft } from "../model/draft.ts"

const hobLevels: readonly HobLevel[] = ["low", "mediumLow", "medium", "mediumHigh", "high"]

/** Fields most edits leave alone, folded away until asked for. */
export const More = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <details className="group">
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md text-callout text-accent dense:min-h-9">
      <span className="transition-transform group-open:rotate-90">
        <Icon icon={ChevronRight} size={16} />
      </span>
      {label}
    </summary>
    <div className="flex flex-col gap-3 pt-1">{children}</div>
  </details>
)

const Area = ({
  label,
  value,
  onChange
}: {
  readonly label: string
  readonly value: string
  readonly onChange: (value: string) => void
}) => {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-footnote font-medium text-text-muted">
        {label}
      </label>
      <textarea
        id={id}
        rows={3}
        className="w-full rounded-md bg-surface-muted px-4 py-3 text-body text-text"
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
    </div>
  )
}

export const RecipeDetailFields = ({
  draft,
  onChange
}: {
  readonly draft: RecipeDraft
  readonly onChange: (change: Partial<RecipeDraft>) => void
}) => {
  const { t } = useI18n()
  const words = t.kitchen.editor
  const names = t.kitchen.history.details
  return (
    <>
      <Area
        label={names.description}
        value={draft.description}
        onChange={(description) => {
          onChange({ description })
        }}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        {(["prepMinutes", "cookMinutes", "totalMinutes"] as const).map((key) => (
          <TextField
            key={key}
            label={names[key]}
            inputMode="numeric"
            value={draft[key]}
            onValueChange={(value) => {
              onChange({ [key]: value })
            }}
          />
        ))}
      </div>
      <Area
        label={words.onePerLine(names.tips)}
        value={draft.tips}
        onChange={(tips) => {
          onChange({ tips })
        }}
      />
      <Area
        label={words.onePerLine(names.equipment)}
        value={draft.equipment}
        onChange={(equipment) => {
          onChange({ equipment })
        }}
      />
      <Area
        label={names.storage}
        value={draft.storage}
        onChange={(storage) => {
          onChange({ storage })
        }}
      />
    </>
  )
}

export const IngredientDetailFields = ({
  line,
  position,
  onChange
}: {
  readonly line: IngredientDraft
  readonly position: number
  readonly onChange: (change: Partial<IngredientDraft>) => void
}) => {
  const { t } = useI18n()
  const words = t.kitchen.editor
  return (
    <div role="group" aria-label={words.unnamed(position)} className="flex flex-col gap-3">
      <TextField
        label={words.note}
        value={line.note}
        onValueChange={(note) => {
          onChange({ note })
        }}
      />
      <TextField
        label={words.group}
        value={line.group}
        onValueChange={(group) => {
          onChange({ group })
        }}
      />
      <TextField
        label={words.substitutes}
        value={line.substitutes}
        onValueChange={(substitutes) => {
          onChange({ substitutes })
        }}
      />
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body text-text dense:min-h-9">
        <input
          type="checkbox"
          className="size-5 accent-accent"
          checked={line.optional}
          onChange={(event) => {
            onChange({ optional: event.target.checked })
          }}
        />
        {words.optional}
      </label>
    </div>
  )
}

export const StepDetailFields = ({
  step,
  position,
  lines,
  onChange
}: {
  readonly step: StepDraft
  readonly position: number
  readonly lines: readonly IngredientDraft[]
  readonly onChange: (change: Partial<StepDraft>) => void
}) => {
  const { t } = useI18n()
  const words = t.kitchen.editor
  const heatId = useId()
  const unitName = (unit: IngredientDraft["unit"]) => {
    if (unit === "") return ""
    const name = t.kitchen.units[unit]
    return typeof name === "string" ? name : name(1)
  }
  return (
    <div role="group" aria-label={words.step(position)} className="flex flex-col gap-3">
      <TextField
        label={words.stepTitle}
        value={step.title}
        onValueChange={(title) => {
          onChange({ title })
        }}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={heatId} className="text-footnote font-medium text-text-muted">
          {words.heat}
        </label>
        <select
          id={heatId}
          className="h-12 rounded-md bg-surface-muted px-3 text-body text-text"
          value={step.heat._tag === "Hob" ? step.heat.level : step.heat._tag}
          onChange={(event) => {
            const picked = event.target.value
            const level = hobLevels.find((value) => value === picked)
            if (level !== undefined) onChange({ heat: { _tag: "Hob", level } })
            else onChange({ heat: picked === "Oven" ? { _tag: "Oven", celsius: "" } : { _tag: "None" } })
          }}
        >
          <option value="None">{words.noHeat}</option>
          {hobLevels.map((level) => (
            <option key={level} value={level}>
              {t.kitchen.history.hob[level]}
            </option>
          ))}
          <option value="Oven">{words.oven}</option>
        </select>
      </div>
      {step.heat._tag === "Oven" ? (
        <TextField
          label={words.celsius}
          inputMode="numeric"
          value={step.heat.celsius}
          onValueChange={(celsius) => {
            onChange({ heat: { _tag: "Oven", celsius } })
          }}
        />
      ) : null}
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-footnote font-medium text-text-muted">{words.uses}</legend>
        {lines.map((line, index) => {
          const name = line.name.trim() === "" ? words.unnamed(index + 1) : line.name
          const use = step.uses.find((candidate) => candidate.line === line.key)
          return (
            <div key={line.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 text-body text-text dense:min-h-9">
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-accent"
                  checked={use !== undefined}
                  onChange={(event) => {
                    onChange({
                      uses: event.target.checked
                        ? [...step.uses, { line: line.key, quantity: "", unit: line.unit }]
                        : step.uses.filter((candidate) => candidate.line !== line.key)
                    })
                  }}
                />
                <span className="min-w-0 break-words">{name}</span>
              </label>
              {use === undefined || use.unit === "" ? null : (
                <TextField
                  className="w-28"
                  labelVisible={false}
                  label={words.useAmount(name, unitName(use.unit))}
                  placeholder={unitName(use.unit)}
                  inputMode="decimal"
                  value={use.quantity}
                  onValueChange={(quantity) => {
                    onChange({
                      uses: step.uses.map((candidate) =>
                        candidate.line === line.key ? { ...candidate, quantity } : candidate
                      )
                    })
                  }}
                />
              )}
            </div>
          )
        })}
      </fieldset>
      <Area
        label={words.doneWhen}
        value={step.doneWhen}
        onChange={(doneWhen) => {
          onChange({ doneWhen })
        }}
      />
    </div>
  )
}
