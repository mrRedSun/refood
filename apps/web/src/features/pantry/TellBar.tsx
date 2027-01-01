import { outageText } from "@refood/domain"
import { Composer, cx, IconButton, useSpring, X } from "@refood/ui"
import { motion } from "motion/react"
import { useState } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { AtWork, useNow } from "../chat/ChefAtWork.tsx"
import { musing } from "../chat/thinking.ts"
import type { Bar } from "./model/store.ts"
import type { PantryView } from "./usePantryView.ts"

const Working = ({ since }: { readonly since: number }) => {
  const { t } = useI18n()
  const now = useNow(true)
  const [seed] = useState(() => Math.floor(since))
  const { lines } = t.chat.thinking
  const { index, seconds } = musing(seed, Math.max(0, now - since), lines.length)
  return (
    <>
      <span role="status" className="sr-only">
        {t.pantry.tellWorking}
      </span>
      <AtWork text={lines[index] ?? t.pantry.tellWorking} seconds={seconds} />
    </>
  )
}

/** What there is to say over the field: the chef at work, a question, or that it failed. */
const Answer = ({ bar, view }: { readonly bar: Bar; readonly view: PantryView }) => {
  const { locale, t } = useI18n()
  const { reduced, transition } = useSpring("gentle")
  const { status } = bar
  if (status._tag === "Idle") return null
  return (
    <motion.div
      key={status._tag}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
      transition={transition}
      // Its foot is tucked under the field, so that the two read as one.
      className="glass-strong glass-rim -mb-7 flex items-start gap-1 rounded-t-sheet pt-1 pr-1 pb-8 pl-4 shadow-floating"
    >
      <div className="min-w-0 flex-1">
        {status._tag === "Working" ? (
          <Working since={status.since} />
        ) : (
          <p
            role={status._tag === "Failed" ? "alert" : "status"}
            className={cx("py-2.5 text-callout whitespace-pre-line text-text dense:py-1.5")}
          >
            {status._tag !== "Failed"
              ? status.words
              : status.failure === undefined
                ? t.pantry.tellFailed
                : `${outageText("model", status.failure, locale)} ${t.pantry.textKept}`}
          </p>
        )}
      </div>
      {status._tag === "Working" ? null : <IconButton icon={X} label={t.close} onClick={view.store.quiet} />}
    </motion.div>
  )
}

/** One field for saying in plain words what was bought, used or ran out. */
export const TellBar = ({ view }: { readonly view: PantryView }) => {
  const { t, locale } = useI18n()
  const { bar } = view.store.state
  return (
    <div className="flex flex-col">
      <Answer bar={bar} view={view} />
      <Composer
        className="relative"
        value={bar.text}
        onValueChange={view.store.type}
        onSend={(text) => {
          view.store.tell(text, locale)
        }}
        label={t.pantry.tellLabel}
        placeholder={t.pantry.tellPlaceholder}
        sendLabel={t.pantry.tellSend}
        maxLength={500}
        streaming={bar.status._tag === "Working" || !view.online}
      />
    </div>
  )
}
