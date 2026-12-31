import { Button, Sheet, Skeleton, TextField, Upload, Icon } from "@refood/ui"
import { Option } from "effect"
import { useMemo, useState } from "react"
import { useCall } from "../../../api/useCall.ts"
import { useRemote } from "../../../api/useRemote.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { recipeCalls, type PhotoPick, type PhotoSourceName, type RecipeRecord } from "../api/RecipeApi.ts"
import { failureText, PhotoCreditLine, Problem, type ViewFailure } from "./shared.tsx"

export interface PhotoSheetProps {
  readonly open: boolean
  readonly recipe: RecipeRecord
  readonly onClose: () => void
  readonly onRecipe: (recipe: RecipeRecord) => void
  readonly onReload: () => void
}

const sourceNames: Readonly<Record<PhotoSourceName, string>> = {
  wikipedia: "Wikipedia",
  wikimediaCommons: "Wikimedia Commons",
  theMealDb: "TheMealDB",
  openverse: "Openverse"
}

const Picker = ({ recipe, onRecipe, onReload, onClose }: Omit<PhotoSheetProps, "open">) => {
  const { t } = useI18n()
  const words = t.kitchen.photos
  const call = useCall()
  const query = useMemo(() => recipeCalls.findPhotos(recipe.id), [recipe.id])
  const { state, reload } = useRemote(query)
  const [link, setLink] = useState("")
  const [badLink, setBadLink] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<Option.Option<ViewFailure>>(Option.none())

  const choose = (pick: PhotoPick) => {
    setSaving(true)
    setFailure(Option.none())
    void call(recipeCalls.choosePhoto(recipe.id, recipe.revisionId, pick)).then((outcome) => {
      setSaving(false)
      if (outcome._tag === "Ok") onRecipe(outcome.value)
      else if (outcome._tag === "Err") setFailure(Option.some(outcome.error))
    })
  }

  const found = () => {
    switch (state._tag) {
      case "Loading":
        return (
          <div role="status" aria-label={words.searching} className="grid grid-cols-2 gap-3 dense:grid-cols-4">
            <Skeleton className="aspect-square w-full rounded-lg" />
            <Skeleton className="aspect-square w-full rounded-lg" />
          </div>
        )
      case "Failed":
        return (
          <div className="flex flex-col gap-2">
            <Problem text={failureText(t, state.error)} />
            <Button variant="secondary" onClick={reload}>
              {t.tryAgain}
            </Button>
          </div>
        )
      case "Ready":
        return (
          <div className="flex flex-col gap-3">
            {state.value.unavailable.length === 0 ? null : (
              <p className="text-footnote text-text-muted">
                {words.unavailable(state.value.unavailable.map((source) => sourceNames[source]).join(", "))}
              </p>
            )}
            {state.value.offers.length === 0 ? (
              <p className="text-callout text-text-muted">{words.none}</p>
            ) : (
              <ul className="grid grid-cols-2 gap-3 dense:grid-cols-4">
                {state.value.offers.map((offer) => (
                  <li key={offer.photo.url} className="flex flex-col gap-1">
                    <button
                      type="button"
                      aria-label={words.choose(offer.title)}
                      disabled={saving}
                      className="aspect-square overflow-hidden rounded-lg bg-surface-muted transition-transform duration-150 active:scale-[0.97] disabled:opacity-40"
                      onClick={() => {
                        choose({ _tag: "Found", ref: offer.ref })
                      }}
                    >
                      <img src={offer.photo.thumbnailUrl} alt="" loading="lazy" className="size-full object-cover" />
                    </button>
                    <PhotoCreditLine photo={offer.photo} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )
    }
  }

  return (
    <div className="flex flex-col gap-5 pb-2">
      {Option.match(failure, {
        onNone: () => null,
        onSome: (error) => (
          <div className="flex flex-col gap-2">
            <Problem text={failureText(t, error)} />
            {error._tag === "RevisionConflict" ? (
              <Button
                variant="secondary"
                onClick={() => {
                  onClose()
                  onReload()
                }}
              >
                {t.kitchen.failures.reload}
              </Button>
            ) : null}
          </div>
        )
      })}
      {found()}
      <label className="relative flex min-h-13 cursor-pointer items-center justify-center gap-2 rounded-full bg-surface-muted text-body font-medium text-text focus-within:outline-2 focus-within:outline-focus dense:min-h-9 dense:self-start dense:rounded-md dense:px-4 dense:text-callout">
        <Icon icon={Upload} size={20} />
        {words.upload}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={saving}
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file !== undefined) choose({ _tag: "Upload", file })
          }}
        />
      </label>
      <form
        noValidate
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          const url = URL.parse(link.trim())
          if (url?.protocol === "https:") choose({ _tag: "Link", url: url.href })
          else setBadLink(true)
        }}
      >
        <TextField
          type="url"
          label={words.linkLabel}
          value={link}
          {...(badLink ? { error: words.invalidLink } : {})}
          onValueChange={(value) => {
            setLink(value)
            setBadLink(false)
          }}
        />
        <Button type="submit" variant="secondary" disabled={saving}>
          {words.useLink}
        </Button>
      </form>
    </div>
  )
}

export const PhotoSheet = ({ open, ...props }: PhotoSheetProps) => {
  const { t } = useI18n()
  return (
    <Sheet open={open} onClose={props.onClose} title={t.kitchen.photos.title} closeLabel={t.close} wide>
      <Picker {...props} />
    </Sheet>
  )
}
