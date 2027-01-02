import {
  lineNutrition,
  type Ingredient,
  type NutritionTotals,
  type RecipeContent,
  figureText,
  scaleTotals
} from "@refood/domain"
import { Check, cx, Icon } from "@refood/ui"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import { CorrectFigures } from "../../foods/CorrectFigures.tsx"
import { useFoodCorrections, useFoods } from "../../foods/Foods.tsx"
import { amountParts, confidenceText, formatAmount } from "../model/amounts.ts"
import { ingredientGroups } from "../model/linking.ts"
import type { Chosen } from "./useChosen.ts"

/** Ticking ingredients off while cooking. */
export interface Ticking {
  readonly checked: ReadonlySet<number>
  readonly onCheck: (index: number, on: boolean) => void
}

const weightUnits = new Set(["g", "kg"])

/**
 * What else is known about an ingredient, shown under the chosen one: what the Recipe says, and what
 * it is counted with, saying what of that is an estimate. Its figures are one person's share of the
 * line, in a Recipe written for `servings`.
 */
const useDetails = (servings: number) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cards
  const foods = useFoods()
  const nutritionText = (values: NutritionTotals, approximate: boolean) =>
    words.nutritionLine(
      figureText(locale, values.kcal, approximate),
      formatNumber(locale, Math.round(values.proteinG)),
      formatNumber(locale, Math.round(values.fatG)),
      formatNumber(locale, Math.round(values.carbsG))
    )
  /**
   * The lines on the figures of the ingredient as written, which the one on screen may translate,
   * counted within its Recipe, so that oil for frying counts as the total does.
   */
  const figures = (content: RecipeContent, index: number, written: Ingredient): readonly string[] => {
    const found = lineNutrition(
      {
        ingredients: content.ingredients.map((line, position) => (position === index ? written : line)),
        steps: content.steps,
        servings
      },
      index,
      foods
    )
    if (found._tag === "Uncounted") {
      return [
        ...Option.match(written.nutrition, {
          onNone: () => [],
          onSome: (per100g) => [`${words.nutritionPer100g}: ${nutritionText(per100g, false)}`]
        }),
        words.uncountedLine[found.reason]
      ]
    }
    const { source, totals, estimates } = found
    // An estimated food goes by the name its line gave it.
    const food =
      source._tag === "Food" && source.food.source._tag !== "Estimate" ? source.food[locale][0] : written.name
    return [
      `${words.nutritionPerPerson}: ${nutritionText(scaleTotals(totals, 1 / servings), estimates.length > 0)}`,
      ...estimates.map((estimate) => words.estimate[estimate](food)),
      ...(source._tag === "Food" ? [words.figuresFrom[source.food.source._tag]] : [])
    ]
  }
  return (content: RecipeContent, index: number, ingredient: Ingredient, written: Ingredient): readonly string[] => {
    const perStep = content.steps.flatMap((step, position) =>
      (step.uses ?? []).flatMap((use) =>
        use.ingredient === index && use.amount !== undefined
          ? [words.amountAtStep(position + 1, formatAmount(t, locale, use.amount))]
          : []
      )
    )
    const lines = perStep.length > 1 ? [perStep.join(", ")] : []
    if (Option.isSome(ingredient.grams) && !Option.exists(ingredient.amount, ({ unit }) => weightUnits.has(unit))) {
      lines.push(`${words.weight}: ${formatAmount(t, locale, { quantity: ingredient.grams.value, unit: "g" })}`)
    }
    if (ingredient.substitutes !== undefined && ingredient.substitutes.length > 0) {
      lines.push(`${words.substitutes}: ${ingredient.substitutes.join(", ")}`)
    }
    if (ingredient.asWritten !== undefined) lines.push(`${words.source}: ${ingredient.asWritten}`)
    lines.push(...figures(content, index, written))
    if (Option.isSome(ingredient.confidence)) {
      const { level, label, detail } = confidenceText(t, ingredient.confidence.value)
      // An unverified amount says so whether or not it is chosen.
      if (level !== "unverified") lines.push(label)
      if (Option.isSome(detail)) lines.push(detail.value)
    }
    return lines
  }
}

const Amount = ({ ingredient }: { readonly ingredient: Ingredient }) => {
  const { t, locale } = useI18n()
  return Option.match(ingredient.amount, {
    onNone: () => <span className="text-footnote text-text-muted">{t.kitchen.recipe.toTaste}</span>,
    onSome: (amount) => {
      const [number, unit] = amountParts(t, locale, amount)
      return (
        <span className="tabular-nums">
          <span className="font-semibold text-text">{number}</span> <span className="text-text-muted">{unit}</span>
        </span>
      )
    }
  })
}

const Row = ({
  content,
  written,
  servings,
  index,
  ingredient,
  chosen,
  ticking
}: {
  readonly content: RecipeContent
  readonly written: Ingredient
  readonly servings: number
  readonly index: number
  readonly ingredient: Ingredient
  readonly chosen: Chosen
  readonly ticking: Ticking | undefined
}) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  const details = useDetails(servings)
  const { correctable } = useFoodCorrections()
  const marked = chosen.isChosen(index)
  const pinned = chosen.isPinned(index)
  const ticked = ticking?.checked.has(index) === true
  const confidence = Option.map(ingredient.confidence, (value) => confidenceText(t, value))
  return (
    <li className="flex flex-col">
      <div className="flex items-start gap-2">
        <button
          type="button"
          aria-expanded={pinned}
          data-marked={marked ? "" : undefined}
          {...chosen.control(index)}
          className="grid min-h-11 min-w-0 flex-1 cursor-pointer grid-cols-[5.25rem_minmax(0,1fr)] items-baseline gap-3 py-2 text-left text-body dense:min-h-9 dense:py-1.5"
        >
          <Amount ingredient={ingredient} />
          <span className={cx("min-w-0 break-words", ticked ? "text-text-muted line-through" : "text-text")}>
            <span lang={content.locale} className={marked ? "marker" : undefined}>
              {ingredient.name}
            </span>
            {ingredient.note === undefined && ingredient.optional !== true ? null : (
              <span className="block text-footnote text-text-muted">
                {ingredient.note === undefined ? null : <span lang={content.locale}>{ingredient.note}</span>}
                {ingredient.note !== undefined && ingredient.optional === true ? ", " : null}
                {ingredient.optional === true ? words.optional : null}
              </span>
            )}
            {Option.isSome(confidence) && confidence.value.level === "unverified" ? (
              <span data-confidence="unverified" className="block text-footnote text-danger">
                {confidence.value.label}
              </span>
            ) : null}
            {pinned
              ? details(content, index, ingredient, written).map((line) => (
                  <span key={line} className="block text-footnote text-text-muted">
                    {line}
                  </span>
                ))
              : null}
          </span>
        </button>
        {ticking === undefined ? null : (
          <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center dense:size-9">
            <input
              type="checkbox"
              aria-label={ingredient.name}
              lang={content.locale}
              checked={ticked}
              onChange={(event) => {
                ticking.onCheck(index, event.target.checked)
              }}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className={cx(
                "flex size-6 items-center justify-center rounded-full border-[1.5px] transition-colors",
                "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus",
                ticked ? "border-accent bg-accent text-on-accent" : "border-border-strong text-transparent"
              )}
            >
              <Icon icon={Check} size={14} />
            </span>
          </label>
        )}
      </div>
      {/* The figures count for the food, as the Recipe was written, whatever the screen shows. */}
      {pinned && ticking === undefined && correctable ? (
        <div className="pl-[6rem]">
          <CorrectFigures line={written} />
        </div>
      ) : null}
    </li>
  )
}

/** The ingredients of a Recipe at the servings on screen: amount and name in two columns. */
export const IngredientList = ({
  content,
  written,
  chosen,
  ticking
}: {
  readonly content: RecipeContent
  /** What the nutrition is counted from: the Recipe as written, neither translated nor scaled. */
  readonly written: RecipeContent
  readonly chosen: Chosen
  readonly ticking?: Ticking
}) => (
  <div className="flex flex-col">
    {ingredientGroups(content).map((group) => (
      <div key={group.name}>
        {group.name === "" ? null : (
          <h3 lang={content.locale} className="pt-4 pb-1 text-footnote text-text-muted">
            {group.name}
          </h3>
        )}
        <ul>
          {group.entries.map(({ index, ingredient }) => (
            <Row
              key={index}
              content={content}
              written={written.ingredients[index] ?? ingredient}
              servings={written.servings}
              index={index}
              ingredient={ingredient}
              chosen={chosen}
              ticking={ticking}
            />
          ))}
        </ul>
      </div>
    ))}
  </div>
)
