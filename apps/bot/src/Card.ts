import { clipText, type Confidence, type Ingredient, type Locale } from "@refood/domain"
import type { ImportDraft } from "@refood/importer"
import { Option } from "effect"
import { type Messages, messages } from "./Messages.ts"
import { escapeHtml, telegramLimit } from "./Text.ts"

const clip = (text: string, limit: number) => clipText(text, limit, { measure: "utf16", ellipsis: "…" })

const confidenceNote = (confidence: Confidence, text: Messages): Option.Option<string> => {
  switch (confidence._tag) {
    case "FromSource":
      return Option.none()
    case "FromFrame":
      return Option.some(confidence.media === "photo" ? text.fromPhoto : text.fromFrame)
    case "Estimated":
      return Option.some(text.estimate)
  }
}

const ingredientLine = (ingredient: Ingredient, text: Messages): string => {
  const amount = Option.match(ingredient.amount, {
    onNone: () => "",
    onSome: (value) => ` — ${value.quantity.toString()} ${value.unit}`
  })
  const note = Option.match(
    Option.flatMap(ingredient.confidence, (confidence) => confidenceNote(confidence, text)),
    { onNone: () => "", onSome: (value) => ` <i>(${escapeHtml(value)})</i>` }
  )
  return `• ${escapeHtml(clip(ingredient.name, 120) + amount)}${note}`
}

/**
 * A draft as one Telegram message in HTML. Whole lines are added while they fit, so markup is
 * never cut; the budget counts the markup too, which is stricter than Telegram's own count.
 */
export const renderRecipeCard = (draft: ImportDraft, locale: Locale, footnote: string): string => {
  const text = messages[locale]
  const header = [
    `<b>${escapeHtml(clip(draft.title, 200))}</b>`,
    ...Option.match(draft.servings, { onNone: () => [], onSome: (count) => [text.servings(count)] })
  ]
  const body = [
    ...(draft.ingredients.length > 0 ? [`\n<b>${text.ingredients}</b>`] : []),
    ...draft.ingredients.map((ingredient) => ingredientLine(ingredient, text)),
    ...(draft.steps.length > 0 ? [`\n<b>${text.method}</b>`] : []),
    ...draft.steps.map((step, index) => `${(index + 1).toString()}. ${escapeHtml(clip(step.text, 600))}`)
  ]
  // A link too long to keep whole is left out rather than cut.
  const link = Option.filter(draft.sourceUrl, (url) => url.length <= 500)
  const footer = [
    "",
    ...draft.grounding.slice(0, 3).map((source) => `<i>${escapeHtml(text.grounded(clip(source.title, 100)))}</i>`),
    ...Option.match(link, { onNone: () => [], onSome: (url) => [`${text.source}: ${escapeHtml(url)}`] }),
    ...(footnote === "" ? [] : [escapeHtml(footnote)])
  ]
  const shortened = `<i>${text.shortened}</i>`
  const reserved = [...header, ...footer, shortened].join("\n").length + 1
  const kept: string[] = []
  let used = reserved
  for (const line of body) {
    if (used + line.length + 1 > telegramLimit) {
      break
    }
    kept.push(line)
    used += line.length + 1
  }
  return [...header, ...kept, ...(kept.length < body.length ? [shortened] : []), ...footer].join("\n")
}
