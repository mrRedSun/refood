import type { RecipeContent } from "@refood/domain"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import { splitDuration } from "../../cooking/model/duration.ts"
import { mostlyUncounted, perServing, timedMinutes } from "../model/library.ts"

export const useMinutesText = () => {
  const { t } = useI18n()
  return (minutes: number): string => {
    const { hours, minutes: rest } = splitDuration(minutes * 60)
    return t.kitchen.cooking.duration(hours, rest, 0)
  }
}

/** How long it takes, how much of that is work, and what a serving holds: values first, words after. */
export const Facts = ({ content }: { readonly content: RecipeContent }) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cards
  const minutes = useMinutesText()
  const total = content.totalMinutes
  const facts: (readonly [value: string, label: string])[] = []
  if (total !== undefined) facts.push([minutes(total), ""])
  if (content.prepMinutes !== undefined) facts.push([minutes(content.prepMinutes), words.handsOnLabel])
  Option.match(perServing(content), {
    onNone: () => undefined,
    onSome: (serving) => {
      if (mostlyUncounted(content, serving)) return
      facts.push([formatNumber(locale, Math.round(serving.totals.kcal)), t.kitchen.facts.kcal])
    }
  })
  if (total === undefined && content.prepMinutes === undefined) {
    Option.match(timedMinutes(content), {
      onNone: () => undefined,
      onSome: (timed) => facts.unshift([t.kitchen.facts.timed(timed), ""])
    })
  }
  return facts.length === 0 ? null : (
    <ul className="flex flex-wrap gap-x-4.5 gap-y-0.5 text-body tabular-nums">
      {facts.map(([value, label]) => (
        <li key={`${value} ${label}`}>
          <span className="font-medium text-text">{value}</span>
          {label === "" ? null : <span className="text-text-muted"> {label}</span>}
        </li>
      ))}
    </ul>
  )
}
