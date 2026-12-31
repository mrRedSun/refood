import { Button, Camera, ListGroup, ListRow, Sheet, TextField } from "@refood/ui"
import { useState } from "react"
import { useI18n } from "../../i18n/I18n.tsx"

/** An https link as the Member typed it, or nothing when it is not one. */
export const httpsLink = (text: string): string | undefined => {
  const url = URL.parse(text.trim())
  return url?.protocol === "https:" ? url.href : undefined
}

const ImportForm = ({ onImport }: { readonly onImport: (message: string) => void }) => {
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
      <ListGroup>
        <ListRow icon={Camera} title={t.chat.photoTitle} description={t.chat.photoSoon} />
      </ListGroup>
    </div>
  )
}

/** Quick import: the link goes to the chef as the Member's own message. */
export const ImportSheet = ({
  open,
  onClose,
  onImport
}: {
  readonly open: boolean
  readonly onClose: () => void
  readonly onImport: (message: string) => void
}) => {
  const { t } = useI18n()
  return (
    <Sheet open={open} onClose={onClose} title={t.chat.importTitle} closeLabel={t.close}>
      <ImportForm onImport={onImport} />
    </Sheet>
  )
}
