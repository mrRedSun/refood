import { nextVersion, scaleRecipe, Servings, type Locale, type RecipeContent, type RecipeId } from "@refood/domain"
import {
  ArrowLeft,
  Button,
  ChefHat,
  CloudOff,
  History,
  Icon,
  IconButton,
  Image,
  Languages,
  PenLine,
  RotateCcw,
  SegmentedControl,
  Sheet,
  Skeleton,
  Stepper,
  TopBar,
  Trash2,
  useSpring
} from "@refood/ui"
import { Option } from "effect"
import { motion } from "motion/react"
import { useEffect, useMemo, useState } from "react"
import { useCall } from "../../../api/useCall.ts"
import { useRemote } from "../../../api/useRemote.ts"
import { useNotices } from "../../../app/Notices.tsx"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { languageNames, languageOrder, useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import { recipeCalls, type RecipeRecord } from "../api/RecipeApi.ts"
import { draftOf } from "../model/draft.ts"
import { perServing, timedMinutes } from "../model/library.ts"
import { useTranslation, type TranslationView } from "../useTranslation.ts"
import { HistorySheet } from "./HistorySheet.tsx"
import { PhotoSheet } from "./PhotoSheet.tsx"
import { RecipeEditor } from "./RecipeEditor.tsx"
import { failureText, IngredientAmount, PhotoCreditLine, Problem } from "./shared.tsx"

export interface DetailScreenProps {
  readonly id: RecipeId
  readonly onBack: () => void
  /** Called when Undo has brought a deleted Recipe back. */
  readonly onRestored: () => void
  readonly onCook: (servings: Servings, language: Locale) => void
}

type Panel = "none" | "edit" | "history" | "photo"

const Macros = ({ content }: { readonly content: RecipeContent }) => {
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

const TranslationBar = ({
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

const Detail = ({
  recipe,
  onRecipe,
  onReload,
  onBack,
  onRestored,
  onCook
}: Omit<DetailScreenProps, "id"> & {
  readonly recipe: RecipeRecord
  readonly onRecipe: (recipe: RecipeRecord) => void
  readonly onReload: () => void
}) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.recipe
  const call = useCall()
  const { notify } = useNotices()
  const { reduced, transition } = useSpring("gentle")
  const [servings, setServings] = useState<Option.Option<Servings>>(Option.none())
  const [language, setLanguage] = useState<Locale>(locale)
  // The Member switching the app's language switches the recipe's too.
  const [appLocale, setAppLocale] = useState(locale)
  if (appLocale !== locale) {
    setAppLocale(locale)
    setLanguage(locale)
  }
  const [panel, setPanel] = useState<Panel>("none")
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [editError, setEditError] = useState<Option.Option<{ text: string; conflict: boolean }>>(Option.none())
  const translation = useTranslation(recipe, language)
  const text = translation._tag === "Translated" ? translation.content : recipe.content
  const chosen = Option.getOrElse(servings, () => recipe.content.servings)
  const shown = useMemo(() => scaleRecipe(text, chosen), [text, chosen])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  const remove = () => {
    if (deleting) return
    setDeleting(true)
    void call(recipeCalls.remove(recipe.id, recipe.version)).then((outcome) => {
      if (outcome._tag === "Ok") {
        notify(words.deleted, {
          label: words.undo,
          run: () => {
            // The toast outlives this screen, so the undo runs outside it.
            void call(recipeCalls.undelete(recipe.id, nextVersion(recipe.version))).then((undone) => {
              if (undone._tag === "Ok") onRestored()
              else if (undone._tag === "Err") notify(failureText(t, undone.error))
            })
          }
        })
        onBack()
      } else {
        setDeleting(false)
        if (outcome._tag === "Err") notify(failureText(t, outcome.error))
      }
    })
  }

  return (
    <motion.article
      initial={reduced ? { opacity: 0 } : { opacity: 0, x: 24 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, x: 0 }}
      transition={transition}
      className="pb-8"
    >
      <TopBar
        leading={<IconButton icon={ArrowLeft} label={words.back} onClick={onBack} />}
        trailing={
          <>
            <IconButton
              icon={PenLine}
              label={words.edit}
              onClick={() => {
                setEditError(Option.none())
                setPanel("edit")
              }}
            />
            <IconButton
              icon={History}
              label={words.history}
              onClick={() => {
                setPanel("history")
              }}
            />
            <IconButton icon={Trash2} label={words.delete} disabled={deleting} onClick={remove} />
          </>
        }
      />
      <div className="flex flex-col gap-6 px-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-10">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-1.5">
            <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl bg-surface-muted text-text-muted">
              {Option.match(recipe.photo, {
                onNone: () => <Icon icon={ChefHat} size={48} />,
                onSome: (photo) => <img src={photo.url} alt="" className="size-full object-cover" />
              })}
            </div>
            {Option.match(recipe.photo, { onNone: () => null, onSome: (photo) => <PhotoCreditLine photo={photo} /> })}
            <Button
              variant="ghost"
              icon={Image}
              onClick={() => {
                setPanel("photo")
              }}
            >
              {words.photo}
            </Button>
          </div>
          <header className="flex flex-col gap-1">
            <h1
              className="text-display text-text"
              lang={translation._tag === "Translated" ? language : recipe.content.locale}
            >
              {shown.title}
            </h1>
            {Option.match(timedMinutes(recipe.content), {
              onNone: () => null,
              onSome: (minutes) => <p className="text-callout text-text-muted">{t.kitchen.facts.timed(minutes)}</p>
            })}
          </header>
          <TranslationBar
            view={translation}
            canonical={recipe.content.locale}
            language={language}
            onLanguage={setLanguage}
          />
          <Macros content={shown} />
        </div>

        <div className="flex flex-col gap-6">
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-title text-text">{words.ingredients}</h2>
              <Stepper
                value={chosen}
                min={1}
                max={100}
                valueLabel={t.kitchen.facts.servings(chosen)}
                decreaseLabel={words.fewer}
                increaseLabel={words.more}
                onChange={(value) => {
                  setServings(Option.some(Servings.make(value)))
                }}
              />
            </div>
            <ul className="divide-y divide-border">
              {shown.ingredients.map((ingredient, index) => (
                <li
                  key={`${ingredient.name}-${String(index)}`}
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <span className="text-body text-text">{ingredient.name}</span>
                  <IngredientAmount ingredient={ingredient} />
                </li>
              ))}
            </ul>
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="text-title text-text">{words.method}</h2>
            <ol className="flex flex-col gap-4">
              {shown.steps.map((step, index) => (
                <li key={index} className="flex gap-3">
                  <span className="w-6 shrink-0 text-headline tabular-nums text-text-muted">{index + 1}</span>
                  <p className="text-body text-text">{step.text}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>

        {shown.steps.length === 0 ? null : (
          <div className="sticky bottom-(--nav-bottom) -mx-4 border-t border-border bg-bg px-4 py-2 lg:col-span-2">
            <Button
              size="lg"
              fullWidth
              icon={ChefHat}
              onClick={() => {
                onCook(chosen, language)
              }}
            >
              {words.cook}
            </Button>
          </div>
        )}
      </div>

      <Sheet
        open={panel === "edit"}
        onClose={() => {
          setPanel("none")
        }}
        title={t.kitchen.editor.editTitle}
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
    </motion.article>
  )
}

export const DetailScreen = ({ id, onBack, onRestored, onCook }: DetailScreenProps) => {
  const { t } = useI18n()
  const query = useMemo(() => recipeCalls.get(id), [id])
  const { state, reload, replace } = useRemote(query)
  switch (state._tag) {
    case "Loading":
      return (
        <div role="status" aria-label={t.loading} className="flex flex-col gap-4 p-4">
          <Skeleton className="aspect-[4/3] w-full rounded-xl" />
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-24 w-full" />
        </div>
      )
    case "Failed":
      return (
        <div>
          <TopBar leading={<IconButton icon={ArrowLeft} label={t.kitchen.recipe.back} onClick={onBack} />} />
          <EmptyState
            icon={CloudOff}
            title={t.kitchen.library.failedTitle}
            hint={failureText(t, state.error)}
            action={
              <Button variant="secondary" icon={RotateCcw} onClick={reload}>
                {t.tryAgain}
              </Button>
            }
          />
        </div>
      )
    case "Ready":
      return (
        <Detail
          recipe={state.value}
          onRecipe={replace}
          onReload={reload}
          onBack={onBack}
          onRestored={onRestored}
          onCook={onCook}
        />
      )
  }
}
