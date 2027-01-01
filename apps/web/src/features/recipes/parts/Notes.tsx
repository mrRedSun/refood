import { ingredientNutrition, type RecipeContent, energyFigure } from "@refood/domain"
import { Option } from "effect"
import type { ReactNode } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { RecipePhoto } from "../api/RecipeApi.ts"
import { useFoods } from "../../foods/Foods.tsx"
import { countedIngredients, perServing } from "../model/library.ts"
import { PhotoCreditLine } from "../views/shared.tsx"

const Note = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <section>
    <h2 className="mb-1.5 text-step text-text">{title}</h2>
    <div className="flex max-w-[62ch] flex-col gap-2.5 text-callout break-words text-text">{children}</div>
  </section>
)

/**
 * Tips, equipment, storage and what one person gets, each only when the Recipe has it, and then the
 * photo's credit, which its licence requires beside it.
 */
export const Notes = ({
  content,
  written,
  photo
}: {
  readonly content: RecipeContent
  /** What the nutrition is counted from: the Recipe as written, neither translated nor scaled. */
  readonly written: RecipeContent
  readonly photo: Option.Option<RecipePhoto>
}) => {
  const foods = useFoods()
  const { t, locale } = useI18n()
  const words = t.kitchen.history.details
  const facts = t.kitchen.facts
  const lang = content.locale
  const tips = content.tips ?? []
  const equipment = content.equipment ?? []
  return (
    <div className="flex flex-col gap-7">
      {tips.length === 0 ? null : (
        <Note title={words.tips}>
          {tips.map((tip, index) => (
            <p key={index} lang={lang}>
              {tip}
            </p>
          ))}
        </Note>
      )}
      {equipment.length === 0 ? null : (
        <Note title={words.equipment}>
          <p lang={lang}>{equipment.join(", ")}</p>
        </Note>
      )}
      {content.storage === undefined ? null : (
        <Note title={words.storage}>
          <p lang={lang}>{content.storage}</p>
        </Note>
      )}
      {Option.match(perServing(written, foods), {
        onNone: () => null,
        onSome: (serving) => {
          const energy = energyFigure(locale, serving)
          // Named as the list on screen names them, which may be a translation.
          const uncounted = content.ingredients.flatMap((ingredient, index) => {
            const line = written.ingredients[index]
            return line !== undefined && ingredientNutrition(line, foods)._tag === "Uncounted" ? [ingredient.name] : []
          })
          return (
            <Note title={facts.perPerson}>
              {Option.match(energy, {
                onNone: () => null,
                onSome: (figure) => (
                  <p className="tabular-nums">
                    {[
                      [facts.protein, serving.totals.proteinG],
                      [facts.fat, serving.totals.fatG],
                      [facts.carbs, serving.totals.carbsG]
                    ]
                      .map(([label, grams]) => `${String(label)} ${facts.grams(Math.round(Number(grams)))}`)
                      .join(" · ")}
                    {` · ${figure} ${facts.kcal}`}
                  </p>
                )
              })}
              {uncounted.length === 0 ? null : (
                <details className="text-text-muted">
                  <summary className="min-h-11 cursor-pointer py-2.5 dense:min-h-0 dense:py-0.5">
                    {facts.counted(countedIngredients(written, serving), written.ingredients.length)}
                  </summary>
                  <p>{facts.uncounted(uncounted.join(", "))}</p>
                </details>
              )}
              <p className="text-footnote text-text-muted">
                {serving.approximate ? `${facts.approximateHint} ` : ""}
                {facts.asListed}
              </p>
            </Note>
          )
        }
      })}
      {Option.match(photo, { onNone: () => null, onSome: (found) => <PhotoCreditLine photo={found} /> })}
    </div>
  )
}
