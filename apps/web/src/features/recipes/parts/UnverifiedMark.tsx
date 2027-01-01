import type { Ingredient } from "@refood/domain"
import { cx, Icon, TriangleAlert } from "@refood/ui"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { confidenceText } from "../model/amounts.ts"

/**
 * A quiet mark beside an amount read from a video frame or a photo and not confirmed, wherever the
 * amount is drawn outside the ingredient list. Its shape says it without colour, and a screen reader
 * reads its words. Amounts that are quoted or estimated get no mark here.
 */
export const UnverifiedMark = ({
  ingredient,
  className
}: {
  readonly ingredient: Ingredient | undefined
  readonly className?: string
}) => {
  const { t } = useI18n()
  if (ingredient === undefined) return null
  const mark = Option.getOrUndefined(Option.map(ingredient.confidence, (confidence) => confidenceText(t, confidence)))
  if (mark?.level !== "unverified") return null
  return (
    <span
      data-confidence="unverified"
      title={mark.label}
      className={cx("inline-flex items-center text-danger", className)}
    >
      <Icon icon={TriangleAlert} size={12} />
      <span className="sr-only">{mark.label}</span>
    </span>
  )
}
