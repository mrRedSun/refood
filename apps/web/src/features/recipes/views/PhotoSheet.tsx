import type { RecipeId } from "@refood/domain"
import { Button, cx, Icon, Search, Sheet, Skeleton, TextField, Upload } from "@refood/ui"
import { Option } from "effect"
import { useMemo, useState } from "react"
import { useCall } from "../../../api/useCall.ts"
import { useRemote } from "../../../api/useRemote.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import {
  recipeCalls,
  type PhotoOffer,
  type PhotoPick,
  type PhotoSearch,
  type PhotoSourceName,
  type RecipeRecord
} from "../api/RecipeApi.ts"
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
  openverse: "Openverse",
  pixabay: "Pixabay"
}

/** One found photo. Its preview may still be on its way, so a skeleton holds the place. */
const Offer = ({
  offer,
  disabled,
  onChoose,
  onBroken
}: {
  readonly offer: PhotoOffer
  readonly disabled: boolean
  readonly onChoose: () => void
  readonly onBroken: () => void
}) => {
  const { t } = useI18n()
  const [loaded, setLoaded] = useState(false)
  return (
    <li className="flex min-w-0 flex-col gap-2">
      <button
        type="button"
        aria-label={t.kitchen.photos.choose(offer.title)}
        disabled={disabled}
        className="relative aspect-square overflow-hidden rounded-lg bg-surface-muted transition-transform duration-150 active:scale-[0.97] disabled:opacity-40"
        onClick={onChoose}
      >
        {loaded ? null : <Skeleton className="absolute inset-0 size-full rounded-lg" />}
        <img
          src={offer.photo.thumbnailUrl}
          alt=""
          loading="lazy"
          className={cx("size-full object-cover", !loaded && "opacity-0")}
          onLoad={() => {
            setLoaded(true)
          }}
          onError={onBroken}
        />
      </button>
      <PhotoCreditLine photo={offer.photo} />
    </li>
  )
}

// The row gap keeps the next photo clear of a credit link's touch target.
const grid = "grid grid-cols-2 gap-x-3 gap-y-2 dense:grid-cols-4"

/** The photos one search found. A photo whose preview fails is taken out, never shown broken. */
const Results = ({
  recipeId,
  search,
  disabled,
  onChoose
}: {
  readonly recipeId: RecipeId
  readonly search: Option.Option<string>
  readonly disabled: boolean
  readonly onChoose: (ref: PhotoOffer["ref"]) => void
}) => {
  const { t } = useI18n()
  const words = t.kitchen.photos
  const term = Option.getOrNull(search)
  const query = useMemo(() => recipeCalls.findPhotos(recipeId, Option.fromNullOr(term)), [recipeId, term])
  const { state, reload } = useRemote(query)
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set())
  // The result a retry was asked from: what is on screen stays until the next one arrives.
  const [retried, setRetried] = useState<PhotoSearch | null>(null)

  const retry = (from: PhotoSearch | null) => {
    setRetried(from)
    setBroken(new Set())
    reload()
  }

  switch (state._tag) {
    case "Loading":
      return (
        <div role="status" aria-label={words.searching} className={grid}>
          <Skeleton className="aspect-square w-full rounded-lg" />
          <Skeleton className="aspect-square w-full rounded-lg" />
        </div>
      )
    case "Failed":
      return (
        <div className="flex flex-col gap-2">
          <Problem text={failureText(t, state.error)} />
          <Button
            variant="secondary"
            onClick={() => {
              retry(null)
            }}
          >
            {t.tryAgain}
          </Button>
        </div>
      )
    case "Ready": {
      const { offers, outage, englishOnly } = state.value
      const shown = offers.filter((offer) => !broken.has(offer.photo.thumbnailUrl))
      // A source that did not answer is told of only when that left the Member with nothing.
      const silent = offers.length === 0 ? outage : undefined
      const found = offers.length === 0 ? words.none : words.previewsFailed
      const nothing = silent === undefined ? found : t.kitchen.failures.photoOutage(silent)
      // Asking again cannot help with a fault of refood's own.
      const retryable = silent === undefined ? offers.length > 0 : silent._tag !== "Refused"
      const retrying = retried === state.value
      const again = (
        <button
          type="button"
          disabled={retrying}
          className="min-h-11 min-w-11 cursor-pointer text-accent underline disabled:opacity-40 dense:min-h-9"
          onClick={() => {
            retry(state.value)
          }}
        >
          {t.tryAgain}
        </button>
      )
      return (
        <div className="flex flex-col gap-2">
          {shown.length === 0 ? (
            <p className="text-callout text-text-muted">{nothing}</p>
          ) : (
            <ul className={grid}>
              {shown.map((offer) => (
                <Offer
                  key={offer.photo.thumbnailUrl}
                  offer={offer}
                  disabled={disabled}
                  onChoose={() => {
                    onChoose(offer.ref)
                  }}
                  onBroken={() => {
                    setBroken((failed) => new Set(failed).add(offer.photo.thumbnailUrl))
                  }}
                />
              ))}
            </ul>
          )}
          {/* Pixabay asks to be named wherever its search results are shown. */}
          {shown.some((offer) => offer.ref._tag === "Pixabay") ? (
            <a
              className="inline-flex min-h-11 items-center self-start text-callout text-accent underline dense:min-h-9"
              href="https://pixabay.com"
              target="_blank"
              rel="noreferrer"
            >
              {words.fromPixabay}
            </a>
          ) : null}
          {englishOnly.length > 0 ? (
            <p className="text-footnote text-text-muted">
              {words.englishOnly(englishOnly.map((source) => sourceNames[source]).join(", "))}
            </p>
          ) : null}
          {shown.length === 0 && retryable ? <p className="text-footnote">{again}</p> : null}
        </div>
      )
    }
  }
}

/** The Member's own words for the search, starting from the Recipe's title. */
const SearchForm = ({ title, onSearch }: { readonly title: string; readonly onSearch: (term: string) => void }) => {
  const { t } = useI18n()
  const words = t.kitchen.photos
  const [draft, setDraft] = useState(title)
  const term = draft.trim()
  return (
    <form
      role="search"
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (term !== "") onSearch(term)
      }}
    >
      <TextField
        type="search"
        label={words.searchLabel}
        leadingIcon={Search}
        maxLength={200}
        value={draft}
        onValueChange={setDraft}
        className="min-w-0 flex-1"
      />
      <Button type="submit" variant="secondary" className="h-12 shrink-0 dense:h-9" disabled={term === ""}>
        {words.search}
      </Button>
    </form>
  )
}

const Picker = ({ recipe, onRecipe, onReload, onClose }: Omit<PhotoSheetProps, "open">) => {
  const { t } = useI18n()
  const words = t.kitchen.photos
  const call = useCall()
  const [search, setSearch] = useState<Option.Option<string>>(Option.none())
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
      <SearchForm
        title={recipe.content.title}
        onSearch={(term) => {
          setSearch(Option.some(term))
        }}
      />
      <Results
        key={Option.getOrElse(search, () => "")}
        recipeId={recipe.id}
        search={search}
        disabled={saving}
        onChoose={(ref) => {
          choose({ _tag: "Found", ref })
        }}
      />
      <label className="relative flex min-h-13 cursor-pointer items-center justify-center gap-2 rounded-tall bg-surface-muted text-body font-medium text-text focus-within:outline-2 focus-within:outline-focus dense:min-h-9 dense:self-start dense:rounded-control dense:px-4 dense:text-callout">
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
        <Button type="submit" variant="secondary" className="dense:self-start" disabled={saving}>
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
