import { reducedTransition, Simmer, usePrefersReducedMotion } from "@refood/ui"
import { Option } from "effect"
import { AnimatePresence, motion } from "motion/react"
import { useEffect, useState } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { thinkingOf } from "./thinking.ts"
import type { AgentTurn } from "./model/turn.ts"

/** The page's clock, read a few times a second while `ticking`. */
export const useNow = (ticking: boolean): number => {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!ticking) return undefined
    const timer = setInterval(() => {
      setNow(performance.now())
    }, 250)
    return () => {
      clearInterval(timer)
    }
  }, [ticking])
  return now
}

/** A line giving way to the next; at once when the Member asks for less motion. */
const Line = ({ text }: { readonly text: string }) => {
  const reduced = usePrefersReducedMotion()
  return reduced ? (
    <span>{text}</span>
  ) : (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={text}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={reducedTransition}
      >
        {text}
      </motion.span>
    </AnimatePresence>
  )
}

/** The simmering line, what the chef is muttering, and for how long. */
export const AtWork = ({ text, seconds }: { readonly text: string; readonly seconds: Option.Option<number> }) => {
  const { t } = useI18n()
  return (
    <div data-thinking="" className="flex min-h-11 items-center gap-2.5 text-callout text-text-muted">
      <Simmer />
      <Line text={text} />
      {Option.match(seconds, {
        onNone: () => null,
        onSome: (value) => <span className="text-footnote tabular-nums">{t.chat.thinking.seconds(value)}</span>
      })}
    </div>
  )
}

/** While a reply is on its way and quiet. */
export const ChefAtWork = ({ turn }: { readonly turn: AgentTurn }) => {
  const { t } = useI18n()
  const now = useNow(turn.status._tag === "Streaming")
  const words = t.chat.thinking
  const thinking = thinkingOf(turn, now, words.lines.length)
  if (thinking._tag === "Away") return null
  const text = thinking.line._tag === "Tool" ? words.tools[thinking.line.kind] : words.lines[thinking.line.index]
  // How far the cart is says more than anything the chef mutters.
  const said = Option.match(turn.progress, {
    onNone: () => text ?? words.announce,
    onSome: ({ done, total }) => words.progress(done, total)
  })
  return <AtWork text={said} seconds={thinking.seconds} />
}
