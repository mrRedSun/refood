import type { Ingredient, RevisionConflict } from "@refood/domain"
import { cx, Icon, Info, TriangleAlert } from "@refood/ui"
import { Option } from "effect"
import type { UnexpectedFailure } from "../../../api/remote.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { Dictionary } from "../../../i18n/dictionary.ts"
import type {
  ImportGone,
  ImportMovedOn,
  ImportsBusy,
  PhotoRejected,
  RecipeFailure,
  RecipePhoto
} from "../api/RecipeApi.ts"
import { amountText, confidenceText } from "../model/amounts.ts"

export type ViewFailure =
  RecipeFailure | RevisionConflict | PhotoRejected | ImportGone | ImportsBusy | ImportMovedOn | UnexpectedFailure

export const failureText = (t: Dictionary, failure: ViewFailure): string => {
  const words = t.kitchen.failures
  switch (failure._tag) {
    case "ApiUnavailable":
    case "UnexpectedFailure":
      return words.unreachable
    case "ImportGone":
      return words.importGone
    case "ImportsBusy":
      return words.importsBusy
    case "ImportMovedOn":
      return words.importMovedOn
    case "RecipeGone":
      return words.gone
    case "SignInRequired":
      return words.signedOut
    case "HouseholdRequired":
      return words.householdRequired
    case "RevisionConflict":
      return words.conflict
    case "PhotoRejected":
      return {
        unsupported: words.photoUnsupported,
        tooLarge: words.photoTooLarge,
        unavailable: words.photoUnavailable
      }[failure.reason]
  }
}

export const Problem = ({ text }: { readonly text: string }) => (
  <p role="alert" className="flex items-start gap-2 text-callout text-danger">
    <Icon icon={TriangleAlert} size={18} className="mt-0.5 shrink-0" />
    <span>{text}</span>
  </p>
)

/** One ingredient's amount with how far it can be trusted. Every screen with amounts uses it. */
export const IngredientAmount = ({ ingredient }: { readonly ingredient: Ingredient }) => {
  const { t, locale } = useI18n()
  const mark = Option.map(ingredient.confidence, (confidence) => confidenceText(t, confidence))
  return (
    <span className="flex flex-col items-end gap-0.5 text-right">
      <span className="text-body tabular-nums text-text">{amountText(t, locale, ingredient)}</span>
      {Option.match(mark, {
        onNone: () => null,
        onSome: ({ level, label, detail }) => (
          <span
            data-confidence={level}
            title={Option.getOrUndefined(detail)}
            className={cx(
              "flex items-center gap-1 text-caption",
              level === "unverified" ? "text-danger" : "text-text-muted"
            )}
          >
            <Icon icon={level === "unverified" ? TriangleAlert : Info} size={12} />
            {label}
            {Option.match(detail, { onNone: () => null, onSome: (text) => <span className="sr-only">{text}</span> })}
          </span>
        )
      })}
    </span>
  )
}

/**
 * The credit of a photo, which CC BY and CC BY-SA require beside it: the author on one line, then the
 * license and the source. The link's touch target reaches down from its text, so the lines stay close.
 */
export const PhotoCreditLine = ({ photo }: { readonly photo: RecipePhoto }) => {
  const { t } = useI18n()
  const words = t.kitchen.recipe
  if (photo.license === "uploaded") return null
  return (
    <div className="min-w-0 text-caption text-text-muted">
      {Option.match(photo.author, {
        onNone: () => null,
        onSome: (author) => (
          <p className="truncate" title={author}>
            {words.photoBy(author)}
          </p>
        )
      })}
      <p className="flex items-start gap-1">
        <span className="shrink-0">{photo.license}</span>
        {Option.match(photo.sourceUrl, {
          onNone: () => null,
          onSome: (url) => (
            <>
              <span aria-hidden="true">·</span>
              <a
                className="inline-flex min-h-11 min-w-11 items-start text-accent underline"
                href={url}
                target="_blank"
                rel="noreferrer"
              >
                {words.photoSource}
              </a>
            </>
          )
        })}
      </p>
    </div>
  )
}

/**
 * The same credit on one line, for a photo with its credit laid over it, so a photo that arrives late
 * moves nothing. The link's touch target reaches past its text.
 */
export const PhotoCreditStrip = ({ photo }: { readonly photo: RecipePhoto }) => {
  const { t } = useI18n()
  const words = t.kitchen.recipe
  if (photo.license === "uploaded") return null
  return (
    <p className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-surface/90 px-2 py-1 text-caption text-text-muted">
      {Option.match(photo.author, {
        onNone: () => null,
        onSome: (author) => (
          <span className="truncate" title={author}>
            {words.photoBy(author)} ·
          </span>
        )
      })}
      <span className="shrink-0">{photo.license}</span>
      {Option.match(photo.sourceUrl, {
        onNone: () => null,
        onSome: (url) => (
          <a
            className="relative ml-auto shrink-0 text-accent underline after:absolute after:-inset-x-2 after:-inset-y-4"
            href={url}
            target="_blank"
            rel="noreferrer"
          >
            {words.photoSource}
          </a>
        )
      })}
    </p>
  )
}
