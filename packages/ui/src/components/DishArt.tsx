import { cx } from "../cx.ts"
import { dishTone } from "./dishTone.ts"

const toneClass = ["bg-dish-1", "bg-dish-2", "bg-dish-3", "bg-dish-4", "bg-dish-5", "bg-dish-6"] as const

/** Three wavy lines, as steam rises, drawn across the plate's colour. */
const steam = (shift: number): string =>
  [0, 1, 2]
    .map((row) => {
      const points = Array.from({ length: 45 }, (_, step) => {
        const x = -20 + step * 10
        const y = 46 + row * 52 + Math.sin(x / 38 + row * 0.9 + shift) * 15
        return `L${String(x)} ${y.toFixed(1)}`
      })
      return `M-20 ${String(46 + row * 52)}${points.join("")}`
    })
    .join("")

/** What stands where a dish has no photo: a steady colour from its name, and steam. */
export const DishArt = ({ name, className }: { readonly name: string; readonly className?: string }) => {
  const tone = dishTone(name)
  return (
    <div data-art="" className={cx("dish-sheen overflow-hidden", toneClass[tone] ?? toneClass[0], className)}>
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 390 330"
        preserveAspectRatio="xMidYMid slice"
        className="size-full fill-none stroke-on-photo opacity-15"
      >
        <path d={steam(tone)} strokeWidth={14} strokeLinecap="round" />
      </svg>
    </div>
  )
}
