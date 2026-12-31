import type { Locale, RecipeContent } from "@refood/domain"
import { Button, ChefHat, cx, Icon, Image, Languages, SegmentedControl, Sheet, Stepper } from "@refood/ui"
import { Option } from "effect"
import { languageNames, languageOrder, useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import { recipeCalls } from "../api/RecipeApi.ts"
import { draftOf } from "../model/draft.ts"
import { perServing, timedMinutes } from "../model/library.ts"
import { useCall } from "../../../api/useCall.ts"
import { useNotices } from "../../../app/Notices.tsx"
import { splitDuration } from "../../cooking/model/duration.ts"
import { Extras } from "../parts/Extras.tsx"
import { IngredientList } from "../parts/IngredientList.tsx"
import { MethodList } from "../parts/Method.tsx"
import type { LinkingControls } from "../parts/useLinking.ts"
import type { TranslationView } from "../useTranslation.ts"
import { HistorySheet } from "./HistorySheet.tsx"
import { PhotoSheet } from "./PhotoSheet.tsx"
import { RecipeEditor } from "./RecipeEditor.tsx"
import { failureText, PhotoCreditLine, Problem } from "./shared.tsx"
import type { Detail } from "./useDetail.ts"

export const Macros = ({ content }: { readonly content: RecipeContent }) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.facts
  return Option.match(perServing(content), {
    onNone: () => null,
    onSome: (total) => (
      <section aria-label={words.perServing} className="flex flex-col gap-2">
        <h2 className="text-footnote font-medium text-text-muted">{words.perServing}</h2>
        <dl className="grid grid-cols-4 gap-2 tabular-nums">
          {(
            [
              [words.kcal, formatNumber(locale, Math.round(total.totals.kcal))],
              [words.protein, words.grams(Math.round(total.totals.proteinG))],
              [words.fat, words.grams(Math.round(total.totals.fatG))],
              [words.carbs, words.grams(Math.round(total.totals.carbsG))]
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse">
              <dt className="text-footnote text-text-muted">{label}</dt>
              <dd className="text-headline text-text">{value}</dd>
            </div>
          ))}
        </dl>
        {total._tag === "Partial" ? (
          <p className="text-footnote text-text-muted">{words.partial(total.missing.join(", "))}</p>
        ) : null}
      </section>
    )
  })
}

export const TranslationBar = ({
  view,
  canonical,
  language,
  onLanguage
}: {
  readonly view: TranslationView
  readonly canonical: Locale
  readonly language: Locale
  readonly onLanguage: (language: Locale) => void
}) => {
  const { t } = useI18n()
  const words = t.kitchen.recipe
  const status = (): string => {
    switch (view._tag) {
      case "Original":
        return ""
      case "Translating":
        return words.translating
      case "Translated":
        return words.translated
      case "Failed":
        return words.translationFailed
      case "Limited":
        return words.translationLimited(Math.max(1, Math.ceil(view.retryAfterSeconds / 60)))
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <SegmentedControl
        label={words.language}
        value={language}
        options={languageOrder.map((value) => ({ value, label: languageNames[value] }))}
        onChange={onLanguage}
      />
      <div role="status" aria-live="polite" className="flex items-center gap-2 text-footnote text-text-muted">
        {view._tag === "Original" ? null : <Icon icon={Languages} size={14} />}
        <span className="flex-1">{status()}</span>
        {view._tag === "Original" ? null : (
          <Button
            variant="ghost"
            onClick={() => {
              onLanguage(canonical)
            }}
          >
            {words.showOriginal}
          </Button>
        )}
      </div>
    </div>
  )
}

export const Photo = ({ detail, change }: { readonly detail: Detail; readonly change?: boolean }) => {
  const { t } = useI18n()
  const { recipe } = detail
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl bg-surface-muted text-text-muted">
        {Option.match(recipe.photo, {
          onNone: () => <Icon icon={ChefHat} size={48} />,
          onSome: (photo) => <img src={photo.url} alt="" className="size-full object-cover" />
        })}
      </div>
      {Option.match(recipe.photo, { onNone: () => null, onSome: (photo) => <PhotoCreditLine photo={photo} /> })}
      {change === true ? (
        <Button
          variant="ghost"
          icon={Image}
          onClick={() => {
            detail.setPanel("photo")
          }}
        >
          {t.kitchen.recipe.photo}
        </Button>
      ) : null}
    </div>
  )
}

export const Heading = ({ detail, className }: { readonly detail: Detail; readonly className: string }) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  const { content } = detail.recipe
  const duration = (minutes: number) => {
    const { hours, minutes: rest } = splitDuration(minutes * 60)
    return t.kitchen.cooking.duration(hours, rest, 0)
  }
  const times = [
    content.totalMinutes === undefined ? undefined : words.total(duration(content.totalMinutes)),
    content.prepMinutes === undefined ? undefined : words.handsOn(duration(content.prepMinutes))
  ].filter((time) => time !== undefined)
  return (
    <header className="flex flex-col gap-1">
      <h1 className={cx("break-words text-text", className)} lang={detail.textLang}>
        {detail.shown.title}
      </h1>
      {detail.shown.description === undefined ? null : (
        <p className="max-w-[68ch] text-body text-text-muted" lang={detail.textLang}>
          {detail.shown.description}
        </p>
      )}
      {times.length > 0 ? (
        <p className="text-callout text-text-muted">{times.join(" · ")}</p>
      ) : (
        Option.match(timedMinutes(content), {
          onNone: () => null,
          onSome: (minutes) => <p className="text-callout text-text-muted">{t.kitchen.facts.timed(minutes)}</p>
        })
      )}
    </header>
  )
}

export const Ingredients = ({ detail, linking }: { readonly detail: Detail; readonly linking: LinkingControls }) => {
  const { t } = useI18n()
  const words = t.kitchen.recipe
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-title text-text">{words.ingredients}</h2>
        <Stepper
          value={detail.chosen}
          min={1}
          max={100}
          valueLabel={t.kitchen.facts.servings(detail.chosen)}
          decreaseLabel={words.fewer}
          increaseLabel={words.more}
          onChange={detail.setServings}
        />
      </div>
      <div lang={detail.textLang}>
        <IngredientList content={detail.shown} linking={linking} />
      </div>
    </section>
  )
}

/** The method, with the Recipe's tips, equipment and storage after it. */
export const Method = ({ detail, linking }: { readonly detail: Detail; readonly linking: LinkingControls }) => {
  const { t } = useI18n()
  const written = detail.recipe.content.servings
  return (
    <section className="@container flex flex-col gap-3">
      <h2 className="text-title text-text">{t.kitchen.recipe.method}</h2>
      <div lang={detail.textLang} className="flex flex-col gap-6">
        <MethodList
          content={detail.shown}
          linking={linking}
          timerKey={`recipe:${detail.recipe.id}`}
          writtenFor={detail.chosen === written ? Option.none() : Option.some(written)}
        />
        <Extras content={detail.shown} />
      </div>
    </section>
  )
}

/** Editing, history and photos, opened from either layout. */
export const DetailPanels = ({ detail }: { readonly detail: Detail }) => {
  const { t } = useI18n()
  const call = useCall()
  const { notify } = useNotices()
  const { recipe, panel, setPanel, saving, setSaving, editError, setEditError, onRecipe, onReload } = detail
  return (
    <>
      <Sheet
        open={panel === "edit"}
        onClose={() => {
          setPanel("none")
        }}
        title={t.kitchen.editor.editTitle}
        wide
        closeLabel={t.close}
      >
        {Option.match(editError, {
          onNone: () => null,
          onSome: ({ text: message, conflict }) => (
            <div className="flex flex-col gap-2 pb-3">
              <Problem text={message} />
              {conflict ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setPanel("none")
                    onReload()
                  }}
                >
                  {t.kitchen.editor.discardAndReload}
                </Button>
              ) : null}
            </div>
          )
        })}
        <RecipeEditor
          initial={draftOf(recipe.content)}
          saving={saving}
          onSave={(content) => {
            setSaving(true)
            void call(recipeCalls.revise(recipe.id, recipe.revisionId, content)).then((outcome) => {
              setSaving(false)
              if (outcome._tag === "Ok") {
                onRecipe(outcome.value)
                setPanel("none")
              } else if (outcome._tag === "Err") {
                setEditError(
                  Option.some({
                    text: failureText(t, outcome.error),
                    conflict: outcome.error._tag === "RevisionConflict"
                  })
                )
              }
            })
          }}
        />
      </Sheet>
      <HistorySheet
        open={panel === "history"}
        recipe={recipe}
        onRecipe={onRecipe}
        onReload={onReload}
        onClose={() => {
          setPanel("none")
        }}
      />
      <PhotoSheet
        open={panel === "photo"}
        recipe={recipe}
        onReload={onReload}
        onClose={() => {
          setPanel("none")
        }}
        onRecipe={(next) => {
          onRecipe(next)
          setPanel("none")
          notify(t.kitchen.photos.saved)
        }}
      />
    </>
  )
}
