import type { RecipeContent } from "@refood/domain"
import { cx } from "@refood/ui"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { stepsUsing } from "../model/linking.ts"
import { stepPace, timeWeight } from "../model/steps.ts"
import { useStepLength } from "./Method.tsx"

/** Whether there is time to draw: a method with no timed step says nothing about it. */
export const hasTimeLine = (content: RecipeContent): boolean =>
  content.steps.some((step) => Option.isSome(step.timerSeconds))

/**
 * The method as a line of time: a part per step, dark for work and light for waiting. The parts of
 * the steps that use the chosen ingredient rise in the marker's colour.
 */
export const TimeLine = ({
  content,
  chosen,
  current = Option.none(),
  onStep,
  legend = true
}: {
  readonly content: RecipeContent
  readonly chosen: Option.Option<number>
  /** The step being cooked. */
  readonly current?: Option.Option<number>
  readonly onStep: (position: number) => void
  readonly legend?: boolean
}) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  const length = useStepLength()
  if (!hasTimeLine(content)) return null
  const used = Option.match(chosen, {
    onNone: (): readonly number[] => [],
    onSome: (index) => stepsUsing(content, index)
  })
  const name = Option.match(chosen, { onNone: () => "", onSome: (index) => content.ingredients[index]?.name ?? "" })
  return (
    <div>
      <ol aria-label={words.timeByStep} className="flex h-5.5 items-end gap-[3px]">
        {content.steps.map((step, position) => {
          const marked = used.includes(position)
          const here = Option.contains(current, position)
          const label = words.timePart(
            position + 1,
            step.title ?? "",
            Option.match(step.timerSeconds, { onNone: () => "", onSome: length })
          )
          return (
            // The weight is a property set through the DOM, which the Content-Security-Policy allows.
            <li key={position} className="flex min-w-2 basis-0" style={{ flexGrow: timeWeight(step) }}>
              <button
                type="button"
                title={label}
                aria-label={label}
                aria-current={here ? "step" : undefined}
                data-marked={marked ? "" : undefined}
                onClick={() => {
                  onStep(position)
                }}
                className="group relative h-5.5 w-full cursor-pointer"
              >
                <span
                  className={cx(
                    "absolute inset-x-0 bottom-0 rounded-[3px] transition-transform duration-200",
                    "h-full origin-bottom",
                    marked ? "scale-y-100 bg-mark" : here ? "scale-y-90" : "scale-y-[0.45] group-hover:scale-y-75",
                    marked ? null : stepPace(step) === "work" ? "bg-accent" : "bg-track"
                  )}
                />
              </button>
            </li>
          )
        })}
      </ol>
      {used.length > 0 ? (
        <p className="pt-2 text-footnote text-text-muted">
          {`${name}: ${used.map((position) => words.stepRef(position + 1)).join(", ")}`}
        </p>
      ) : legend ? (
        <p className="flex flex-wrap gap-x-4.5 pt-2 text-footnote text-text-muted">
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-accent" />
            {words.working}
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-track" />
            {words.waiting}
          </span>
        </p>
      ) : null}
    </div>
  )
}
