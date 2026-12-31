import type { ImportJobId } from "@refood/domain"
import { Button, Sheet, TextField } from "@refood/ui"
import { useState } from "react"
import { useCall } from "../../api/useCall.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { recipeCalls } from "../recipes/api/RecipeApi.ts"
import { failureText, Problem } from "../recipes/views/shared.tsx"

/** An https link as the Member typed it, or nothing when it is not one. */
export const httpsLink = (text: string): string | undefined => {
  const url = URL.parse(text.trim())
  return url?.protocol === "https:" ? url.href : undefined
}

type PhotoState =
  { readonly _tag: "Idle" } | { readonly _tag: "Sending" } | { readonly _tag: "Refused"; readonly reason: string }

/** A photo is not something to say to the chef: it starts an import of its own. */
const PhotoImport = ({ onStarted }: { readonly onStarted: (job: ImportJobId) => void }) => {
  const { t } = useI18n()
  const call = useCall()
  const [state, setState] = useState<PhotoState>({ _tag: "Idle" })
  // A new field after each try, so choosing the same file again counts as a change.
  const [attempt, setAttempt] = useState(0)
  const send = (file: Blob) => {
    setState({ _tag: "Sending" })
    setAttempt((current) => current + 1)
    void call(recipeCalls.startImport({ _tag: "Photo", file })).then((outcome) => {
      if (outcome._tag === "Ok") onStarted(outcome.value)
      else if (outcome._tag === "Err") setState({ _tag: "Refused", reason: failureText(t, outcome.error) })
    })
  }
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-2 text-footnote font-medium text-text-muted">
        {t.chat.photoTitle}
        <input
          key={attempt}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={state._tag === "Sending"}
          className="min-h-11 text-callout text-text"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file !== undefined) send(file)
          }}
        />
      </label>
      {state._tag === "Sending" ? (
        <p role="status" className="text-footnote text-text-muted">
          {t.chat.photoSending}
        </p>
      ) : null}
      {state._tag === "Refused" ? <Problem text={state.reason} /> : null}
    </div>
  )
}

interface ImportHandlers {
  readonly onImport: (message: string) => void
  readonly onStarted: (job: ImportJobId) => void
}

const ImportForm = ({ onImport, onStarted }: ImportHandlers) => {
  const { t } = useI18n()
  const [link, setLink] = useState("")
  const [invalid, setInvalid] = useState(false)
  return (
    <div className="flex flex-col gap-5">
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          const url = httpsLink(link)
          if (url === undefined) setInvalid(true)
          else onImport(t.chat.importMessage(url))
        }}
      >
        <TextField
          type="url"
          inputMode="url"
          label={t.chat.importLink}
          hint={t.chat.importLinkHint}
          value={link}
          {...(invalid ? { error: t.chat.linkInvalid } : {})}
          onValueChange={(value) => {
            setLink(value)
            setInvalid(false)
          }}
        />
        <Button type="submit" fullWidth>
          {t.chat.importSubmit}
        </Button>
      </form>
      <PhotoImport onStarted={onStarted} />
    </div>
  )
}

/** Quick import: a link goes to the chef as the Member's own message, a photo straight to an import. */
export const ImportSheet = ({
  open,
  onClose,
  ...handlers
}: ImportHandlers & {
  readonly open: boolean
  readonly onClose: () => void
}) => {
  const { t } = useI18n()
  return (
    <Sheet open={open} onClose={onClose} title={t.chat.importTitle} closeLabel={t.close}>
      <ImportForm {...handlers} />
    </Sheet>
  )
}
