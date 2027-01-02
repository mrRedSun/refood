import type { MealState } from "@refood/domain"

const filled: Readonly<Record<MealState["_tag"], string | undefined>> = {
  Uncooked: undefined,
  Prepped: "M9 1.5a7.5 7.5 0 0 0 0 15z",
  Cooked: "M9 1.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 1 0 0-15z"
}

/** How far a meal is: an empty circle, a half one and a full one. */
export const StateMark = ({ state, size = 16 }: { readonly state: MealState["_tag"]; readonly size?: number }) => {
  const path = filled[state]
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 18 18" width={size} height={size} className="shrink-0">
      <circle cx={9} cy={9} r={7.5} strokeWidth={1.75} className="fill-none stroke-accent" />
      {path === undefined ? null : <path d={path} className="fill-accent" />}
    </svg>
  )
}
