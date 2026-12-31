import { ingredientTotals, type Ingredient, type RecipeContent } from "@refood/domain"
import { cx } from "@refood/ui"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import { amountText, confidenceText, formatAmount } from "../model/amounts.ts"
import { stepsUsing } from "../model/linking.ts"
import { stepId } from "./useLinking.ts"

const weightUnits = new Set(["g", "kg"])

/** Only what the Recipe knows about an ingredient: nothing is filled in. */
const facts = (ingredient: Ingredient, t: ReturnType<typeof useI18n>["t"], locale: "en" | "uk") => {
  const words = t.kitchen.cards
  const nutritionText = (values: { kcal: number; proteinG: number; fatG: number; carbsG: number }) =>
    words.nutritionLine(
      formatNumber(locale, Math.round(values.kcal)),
      formatNumber(locale, Math.round(values.proteinG)),
      formatNumber(locale, Math.round(values.fatG)),
      formatNumber(locale, Math.round(values.carbsG))
    )
  /** `own` marks a value in the Recipe's words, which is read out in the Recipe's language. */
  const rows: (readonly [label: string, value: string, own?: "own"])[] = [
    [words.amount, amountText(t, locale, ingredient)]
  ]
  if (Option.isSome(ingredient.grams) && !Option.exists(ingredient.amount, (amount) => weightUnits.has(amount.unit))) {
    rows.push([words.weight, formatAmount(t, locale, { quantity: ingredient.grams.value, unit: "g" })])
  }
  if (ingredient.note !== undefined) rows.push([words.preparation, ingredient.note, "own"])
  if (ingredient.substitutes !== undefined && ingredient.substitutes.length > 0) {
    rows.push([words.substitutes, ingredient.substitutes.join(", "), "own"])
  }
  if (ingredient.asWritten !== undefined) rows.push([words.source, ingredient.asWritten, "own"])
  const totals = ingredientTotals(ingredient)
  if (Option.isSome(totals)) rows.push([words.nutritionForAmount, nutritionText(totals.value)])
  else if (Option.isSome(ingredient.nutrition)) {
    rows.push([words.nutritionPer100g, nutritionText(ingredient.nutrition.value)])
  }
  return rows
}

/**
 * What is known about one ingredient, and the steps it goes into. It floats under the row it
 * describes while that row is only pointed at, and takes its place in the page once pinned.
 */
export const IngredientDetails = ({
  id,
  content,
  index,
  scope,
  floating
}: {
  readonly id: string
  readonly content: RecipeContent
  readonly index: number
  readonly scope: string
  readonly floating: boolean
}) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cards
  const ingredient = content.ingredients[index]
  if (ingredient === undefined) return null
  const used = stepsUsing(content, index)
  const mark = Option.map(ingredient.confidence, (confidence) => confidenceText(t, confidence))
  return (
    <div
      id={id}
      role={floating ? "tooltip" : "region"}
      aria-label={ingredient.name}
      className={cx(
        "flex flex-col gap-2 rounded-lg border border-border bg-surface p-3 text-footnote text-text",
        floating ? "pointer-events-none absolute inset-x-0 top-full z-20 shadow-popover" : "my-1"
      )}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {facts(ingredient, t, locale).map(([label, value, own]) => (
          <div key={label} className="contents">
            <dt className="text-text-muted">{label}</dt>
            <dd lang={own === undefined ? undefined : content.locale} className="min-w-0 break-words tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {Option.match(
        Option.flatMap(mark, (value) => value.detail),
        {
          onNone: () => null,
          onSome: (detail) => <p className="text-text-muted">{detail}</p>
        }
      )}
      {used.length === 0 ? null : (
        <p className="flex flex-wrap items-center gap-1.5 text-text-muted">
          <span>{words.usedIn}</span>
          {used.map((position) =>
            floating ? (
              <span key={position} className="tabular-nums text-text">
                {words.stepNumber(position + 1)}
              </span>
            ) : (
              <button
                key={position}
                type="button"
                className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1 rounded-full bg-surface-muted px-3 tabular-nums text-text hover:bg-surface-pressed dense:min-h-8"
                onClick={() => {
                  document.getElementById(stepId(scope, position))?.scrollIntoView({ block: "center" })
                }}
              >
                {words.stepNumber(position + 1)}
              </button>
            )
          )}
        </p>
      )}
    </div>
  )
}
