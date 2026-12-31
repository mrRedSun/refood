import type { Ingredient, RecipeContent } from "@refood/domain"
import { Check, cx, Icon } from "@refood/ui"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { IngredientAmount } from "../views/shared.tsx"
import { ingredientGroups, ingredientIsLinked, ingredientTarget } from "../model/linking.ts"
import { IngredientDetails } from "./IngredientDetails.tsx"
import type { LinkingControls } from "./useLinking.ts"

/** Ticking ingredients off while cooking. */
export interface Ticking {
  readonly checked: ReadonlySet<number>
  readonly onCheck: (index: number, on: boolean) => void
}

const Tick = ({
  name,
  lang,
  checked,
  onChange
}: {
  readonly name: string
  readonly lang: string
  readonly checked: boolean
  readonly onChange: (on: boolean) => void
}) => (
  <label className="relative flex size-11 shrink-0 cursor-pointer items-center justify-center dense:size-8">
    <input
      type="checkbox"
      aria-label={name}
      lang={lang}
      checked={checked}
      onChange={(event) => {
        onChange(event.target.checked)
      }}
      className="peer sr-only"
    />
    <span
      aria-hidden="true"
      className={cx(
        "flex size-6 items-center justify-center rounded-full border-[1.5px] transition-colors dense:size-5",
        "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus",
        checked ? "border-accent bg-accent text-on-accent" : "border-border-strong text-transparent"
      )}
    >
      <Icon icon={Check} size={14} />
    </span>
  </label>
)

const Row = ({
  content,
  index,
  ingredient,
  linking,
  ticking
}: {
  readonly content: RecipeContent
  readonly index: number
  readonly ingredient: Ingredient
  readonly linking: LinkingControls
  readonly ticking: Ticking | undefined
}) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  const target = ingredientTarget(index)
  const pinned = linking.isPinned(target)
  const peeked = linking.isPeeked(target)
  const linked = ingredientIsLinked(content, linking.active, index)
  const id = `${linking.scope}-ingredient-${String(index)}`
  const ticked = ticking?.checked.has(index) === true
  return (
    <li className="relative">
      <div
        data-linked={linked ? "" : undefined}
        className="group flex items-center rounded-md transition-colors data-linked:bg-accent-soft"
      >
        {ticking === undefined ? null : (
          <Tick
            name={ingredient.name}
            lang={content.locale}
            checked={ticked}
            onChange={(on) => {
              ticking.onCheck(index, on)
            }}
          />
        )}
        <button
          type="button"
          aria-expanded={pinned}
          aria-describedby={peeked ? id : undefined}
          {...linking.control(target)}
          className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left dense:min-h-9"
        >
          <span
            className={cx(
              "min-w-0 text-body break-words dense:text-callout group-data-linked:text-on-accent-soft",
              ticked ? "text-text-muted line-through" : "text-text"
            )}
          >
            <span lang={content.locale}>{ingredient.name}</span>
            {ingredient.note === undefined && ingredient.optional !== true ? null : (
              <span className="block text-footnote text-text-muted no-underline group-data-linked:text-on-accent-soft">
                {ingredient.note === undefined ? null : <span lang={content.locale}>{ingredient.note}</span>}
                {ingredient.note !== undefined && ingredient.optional === true ? ", " : null}
                {ingredient.optional === true ? words.optional : null}
              </span>
            )}
          </span>
          <span className="flex shrink-0 flex-col items-end group-data-linked:[&_*]:text-on-accent-soft">
            <IngredientAmount ingredient={ingredient} />
            {ingredient.asWritten === undefined ? null : (
              <span lang={content.locale} className="max-w-[12rem] text-right text-caption text-text-muted">
                {ingredient.asWritten}
              </span>
            )}
          </span>
        </button>
      </div>
      {pinned || peeked ? (
        <IngredientDetails id={id} content={content} index={index} scope={linking.scope} floating={!pinned} />
      ) : null}
      {linked && Option.exists(linking.active, (active) => active._tag === "Step") ? (
        <span className="sr-only">{words.goesInChosenStep}</span>
      ) : null}
    </li>
  )
}

/** The ingredients of a Recipe at the servings on screen, under their groups. */
export const IngredientList = ({
  content,
  linking,
  ticking
}: {
  readonly content: RecipeContent
  readonly linking: LinkingControls
  readonly ticking?: Ticking
}) => (
  <div className="flex flex-col gap-3">
    {ingredientGroups(content).map((group) => (
      <div key={group.name} className="flex flex-col gap-1">
        {group.name === "" ? null : (
          <h4 lang={content.locale} className="px-2 text-footnote font-semibold text-text-muted">
            {group.name}
          </h4>
        )}
        <ul className="flex flex-col gap-px">
          {group.entries.map(({ index, ingredient }) => (
            <Row
              key={index}
              content={content}
              index={index}
              ingredient={ingredient}
              linking={linking}
              ticking={ticking}
            />
          ))}
        </ul>
      </div>
    ))}
  </div>
)
