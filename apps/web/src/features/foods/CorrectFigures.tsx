import { type CorrectedFood, dimensionOf, foodSubject, type Ingredient, referenceFoods } from "@refood/domain"
import { Button, Check, RotateCcw, Sheet, TextField } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { withApi } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { formatNumber } from "../../i18n/plural.ts"
import { useSession } from "../../session/Session.tsx"
import { useFoodCorrections, useFoods } from "./Foods.tsx"

type Field = "kcal" | "proteinG" | "fatG" | "carbsG" | "gramsPerPiece" | "gramsPerMl"

/** A number as a Member types it, with a comma or a point. None for an empty or unreadable one. */
const read = (text: string): number | undefined => {
  const value = Number(text.trim().replace(",", "."))
  return text.trim() === "" || !Number.isFinite(value) || value < 0 ? undefined : value
}

/**
 * Lets a Member give the Household's own figures for the food a line names, which then count in
 * every Recipe with that food, or go back to the usual ones.
 */
export const CorrectFigures = ({ line }: { readonly line: Ingredient }) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cards.correct
  const run = useRun()
  const { notify } = useNotices()
  const { markSignedOut } = useSession()
  const foods = useFoods()
  const { corrections, reload } = useFoodCorrections()
  const [open, setOpen] = useState(false)
  const [values, setValues] = useState<Readonly<Record<Field, string>>>({
    kcal: "",
    proteinG: "",
    fatG: "",
    carbsG: "",
    gramsPerPiece: "",
    gramsPerMl: ""
  })
  const [refused, setRefused] = useState<string | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  const { key } = foodSubject(line, referenceFoods)
  const corrected = corrections.get(key)
  const dimension = Option.map(line.amount, ({ unit }) => dimensionOf(unit))
  const counted = Option.contains(dimension, "count")
  const poured = Option.contains(dimension, "volume")

  const shown = (value: number | undefined) =>
    value === undefined ? "" : formatNumber(locale, Math.round(value * 10) / 10).replace(/\s/gu, "")

  /** The figures it is counted with now, to start from. */
  const start = () => {
    const food = Option.getOrUndefined(Option.map(foods(line), (match) => match.food))
    setValues({
      kcal: shown(food?.per100g.kcal),
      proteinG: shown(food?.per100g.proteinG),
      fatG: shown(food?.per100g.fatG),
      carbsG: shown(food?.per100g.carbsG),
      gramsPerPiece: shown(food?.gramsPerPiece),
      gramsPerMl: shown(food?.gramsPerMl)
    })
    setRefused(undefined)
    setOpen(true)
  }

  const per100g = {
    kcal: read(values.kcal),
    proteinG: read(values.proteinG),
    fatG: read(values.fatG),
    carbsG: read(values.carbsG)
  }
  const complete =
    per100g.kcal !== undefined &&
    per100g.proteinG !== undefined &&
    per100g.fatG !== undefined &&
    per100g.carbsG !== undefined

  const failed = (tag: string) => {
    if (tag === "SignInRequired") {
      markSignedOut()
    } else {
      notify(words.failed)
    }
  }

  const save = () => {
    if (
      per100g.kcal === undefined ||
      per100g.proteinG === undefined ||
      per100g.fatG === undefined ||
      per100g.carbsG === undefined
    ) {
      return
    }
    const piece = counted ? read(values.gramsPerPiece) : undefined
    const ml = poured ? read(values.gramsPerMl) : undefined
    const food: CorrectedFood = {
      key,
      name: line.name.trim().slice(0, 200) || key,
      figures: {
        per100g: { kcal: per100g.kcal, proteinG: per100g.proteinG, fatG: per100g.fatG, carbsG: per100g.carbsG },
        gramsPerPiece: piece === undefined || piece < 0.1 ? null : piece,
        gramsPerMl: ml === undefined || ml < 0.1 ? null : ml,
        negligible: false
      }
    }
    setSaving(true)
    void run(withApi((api) => api.correctFood(food))).then((exit) => {
      setSaving(false)
      const outcome = outcomeOf(exit)
      switch (outcome._tag) {
        case "Ok":
          setOpen(false)
          reload()
          notify(words.saved)
          return
        case "Err":
          if (outcome.error._tag === "FoodFiguresRefused") {
            setRefused(words.refused[outcome.error.reason])
          } else {
            failed(outcome.error._tag)
          }
          return
        case "Interrupted":
          return
      }
    })
  }

  const reset = () => {
    setSaving(true)
    void run(withApi((api) => api.resetFood(key))).then((exit) => {
      setSaving(false)
      const outcome = outcomeOf(exit)
      switch (outcome._tag) {
        case "Ok":
          setOpen(false)
          reload()
          notify(words.wasReset)
          return
        case "Err":
          failed(outcome.error._tag)
          return
        case "Interrupted":
          return
      }
    })
  }

  const field = (name: Field, label: string) => (
    <TextField
      label={label}
      inputMode="decimal"
      value={values[name]}
      onValueChange={(value) => {
        setValues((before) => ({ ...before, [name]: value }))
        setRefused(undefined)
      }}
    />
  )

  return (
    <>
      <button
        type="button"
        className="min-h-11 cursor-pointer self-start text-footnote font-medium text-accent underline-offset-2 hover:underline"
        onClick={start}
      >
        {words.open}
      </button>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false)
        }}
        title={words.title(corrected?.name ?? line.name)}
        closeLabel={t.close}
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (complete && !saving) save()
          }}
        >
          {field("kcal", words.kcal)}
          {field("proteinG", words.protein)}
          {field("fatG", words.fat)}
          {field("carbsG", words.carbs)}
          {counted ? field("gramsPerPiece", words.perPiece) : null}
          {poured ? field("gramsPerMl", words.perMl) : null}
          <p className="text-callout text-text-muted">{words.hint}</p>
          {refused === undefined ? null : (
            <p role="alert" className="text-callout text-danger">
              {refused}
            </p>
          )}
          <Button type="submit" icon={Check} fullWidth disabled={!complete || saving}>
            {words.save}
          </Button>
          {corrected === undefined ? null : (
            <Button type="button" variant="secondary" icon={RotateCcw} fullWidth disabled={saving} onClick={reset}>
              {words.reset}
            </Button>
          )}
        </form>
      </Sheet>
    </>
  )
}
