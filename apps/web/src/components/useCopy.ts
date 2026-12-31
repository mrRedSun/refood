import { useState } from "react"

export type CopyState = "idle" | "copied" | "failed"

/** Copies to the clipboard, and says for each text how that went. */
export const useCopy = () => {
  const [last, setLast] = useState<{ readonly text: string; readonly ok: boolean } | undefined>(undefined)

  const copy = (text: string) => {
    // Inside `then`, so a page without a clipboard (an insecure origin) fails like a refused write.
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => {
          setLast({ text, ok: true })
        },
        () => {
          setLast({ text, ok: false })
        }
      )
  }

  const stateOf = (text: string): CopyState => (last?.text !== text ? "idle" : last.ok ? "copied" : "failed")

  return { copy, stateOf }
}
