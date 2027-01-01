import type { StapleLevel } from "@refood/domain"
import { CircleDashed, Contrast, cx, Icon, type IconGlyph } from "@refood/ui"
import { useI18n } from "../../i18n/I18n.tsx"

/** A level in a shape and a word, so that colour is never what tells them apart. */
const levelLook: Readonly<Record<StapleLevel, { readonly icon: IconGlyph | undefined; readonly className: string }>> = {
  onHand: { icon: undefined, className: "text-text-muted" },
  low: { icon: Contrast, className: "bg-warning-soft font-semibold text-on-warning-soft" },
  out: { icon: CircleDashed, className: "border border-border-strong font-semibold text-text" }
}

/** A staple's level as a small mark. */
export const LevelMark = ({ level, className }: { readonly level: StapleLevel; readonly className?: string }) => {
  const { t } = useI18n()
  const { icon, className: look } = levelLook[level]
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-footnote", look, className)}>
      {icon === undefined ? null : <Icon icon={icon} size={14} />}
      {t.pantry.levels[level]}
    </span>
  )
}
