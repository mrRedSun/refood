import type { Amount, Confidence, Ingredient, Locale } from "@refood/domain"
import { Option } from "effect"
import type { Dictionary } from "../../../i18n/dictionary.ts"
import { formatNumber } from "../../../i18n/plural.ts"

/** An amount's number and its unit, apart, for a list that sets them differently. */
export const amountParts = (t: Dictionary, locale: Locale, amount: Amount): readonly [number: string, unit: string] => {
  const { units } = t.kitchen
  const number = formatNumber(locale, amount.quantity)
  switch (amount.unit) {
    case "g":
    case "kg":
    case "ml":
    case "l":
    case "tsp":
    case "tbsp":
      return [number, units[amount.unit]]
    case "cup":
    case "glass":
    case "piece":
      return [number, units[amount.unit](amount.quantity)]
  }
}

export const formatAmount = (t: Dictionary, locale: Locale, amount: Amount): string =>
  amountParts(t, locale, amount).join(" ")

export const amountText = (t: Dictionary, locale: Locale, ingredient: Ingredient): string =>
  Option.match(ingredient.amount, {
    onNone: () => t.kitchen.recipe.toTaste,
    onSome: (amount) => formatAmount(t, locale, amount)
  })

export interface ConfidenceMarkText {
  /** `unverified` amounts cannot be checked against text and stand out; `sourced` ones quote it. */
  readonly level: "sourced" | "unverified" | "estimated"
  readonly label: string
  readonly detail: Option.Option<string>
}

export const confidenceText = (t: Dictionary, confidence: Confidence): ConfidenceMarkText => {
  const words = t.kitchen.confidence
  switch (confidence._tag) {
    case "FromSource": {
      const labels = {
        text: words.fromText,
        caption: words.fromCaption,
        transcript: words.fromTranscript,
        comment: words.fromComment
      }
      return {
        level: "sourced",
        label: labels[confidence.source],
        detail: Option.some(words.quoted(confidence.quote))
      }
    }
    case "FromFrame":
      return {
        level: "unverified",
        label: confidence.media === "frame" ? words.fromFrame : words.fromPhoto,
        detail: Option.none()
      }
    case "Estimated":
      return { level: "estimated", label: words.estimated, detail: Option.some(words.basis(confidence.basis)) }
  }
}
