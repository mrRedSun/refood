import type { RecipeContent, RecipeRevisionId } from "@refood/domain"
import {
  Button,
  ChangesAppliedCard,
  type ChangesAppliedCardProps,
  cx,
  Icon,
  Minus,
  Plus,
  RotateCcw,
  Sheet,
  Skeleton
} from "@refood/ui"
import { Option } from "effect"
import { useMemo, useState } from "react"
import { useCall } from "../../../api/useCall.ts"
import { useRemote } from "../../../api/useRemote.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { recipeCalls, type RecipePhoto, type RecipeRecord, type RevisionRecord } from "../api/RecipeApi.ts"
import { photoChanged, revisionLines, type DiffLine } from "../model/diff.ts"
import { failureText, Problem, type ViewFailure } from "./shared.tsx"

export interface HistorySheetProps {
  readonly open: boolean
  readonly recipe: RecipeRecord
  readonly onClose: () => void
  readonly onRecipe: (recipe: RecipeRecord) => void
  readonly onReload: () => void
}

const Lines = ({ lines }: { readonly lines: readonly DiffLine[] }) => {
  const { t } = useI18n()
  const words = t.kitchen.history
  if (lines.length === 0) return <p className="text-callout text-text-muted">{words.noChanges}</p>
  return (
    <ul className="flex flex-col gap-1">
      {lines.map((line, index) => (
        <li
          key={index}
          data-diff={line.kind}
          className={cx(
            "flex gap-2 rounded-sm px-2 py-1 text-callout",
            line.kind === "added" ? "bg-accent-soft text-on-accent-soft" : "bg-surface-muted text-text-muted"
          )}
        >
          <Icon icon={line.kind === "added" ? Plus : Minus} size={16} className="mt-0.5 shrink-0" />
          <span className="sr-only">{line.kind === "added" ? words.added : words.removed}: </span>
          <span className={cx(line.kind === "removed" && "line-through")}>{line.text}</span>
        </li>
      ))}
    </ul>
  )
}

/** One revision's picture under its name, or the room it would take. */
const Picture = ({ name, photo }: { readonly name: string; readonly photo: Option.Option<RecipePhoto> }) => {
  const { t } = useI18n()
  const words = t.kitchen.history
  return (
    <figure className="flex min-w-0 flex-1 flex-col gap-1">
      {Option.match(photo, {
        onNone: () => (
          <span className="flex aspect-4/3 items-center justify-center rounded-md bg-surface-muted text-footnote text-text-muted">
            {words.noPhoto}
          </span>
        ),
        onSome: ({ thumbnailUrl }) => (
          <img src={thumbnailUrl} alt={words.photo} className="aspect-4/3 w-full rounded-md object-cover" />
        )
      })}
      <figcaption className="text-footnote text-text-muted">{name}</figcaption>
    </figure>
  )
}

const PhotoChange = ({
  number,
  before,
  after
}: {
  readonly number: number
  readonly before: Option.Option<RecipePhoto>
  readonly after: Option.Option<RecipePhoto>
}) => {
  const { t } = useI18n()
  const words = t.kitchen.history
  return (
    <div className="flex flex-col gap-2">
      <p className="text-callout text-text">{words.photoChanged}</p>
      <div className="flex gap-3">
        <Picture name={words.revision(number)} photo={before} />
        <Picture name={words.current} photo={after} />
      </div>
    </div>
  )
}

interface Restored {
  readonly number: number
  readonly from: RecipeRevisionId
  readonly changes: ChangesAppliedCardProps["changes"]
  readonly undone: boolean
}

const History = ({ recipe, onRecipe, onReload, onClose }: Omit<HistorySheetProps, "open">) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.history
  const call = useCall()
  const query = useMemo(() => recipeCalls.history(recipe.id), [recipe.id])
  const { state, reload } = useRemote(query)
  const [compared, setCompared] = useState<Option.Option<RecipeRevisionId>>(Option.none())
  const [failure, setFailure] = useState<Option.Option<ViewFailure>>(Option.none())
  const [restored, setRestored] = useState<Option.Option<Restored>>(Option.none())
  const [pending, setPending] = useState(false)

  const restore = (revisionId: RecipeRevisionId, after: (next: RecipeRecord) => void) => {
    setPending(true)
    setFailure(Option.none())
    void call(recipeCalls.restore(recipe.id, revisionId, recipe.revisionId)).then((outcome) => {
      setPending(false)
      if (outcome._tag === "Ok") {
        onRecipe(outcome.value)
        after(outcome.value)
        setCompared(Option.none())
        reload()
      } else if (outcome._tag === "Err") setFailure(Option.some(outcome.error))
    })
  }

  const entry = (revision: RevisionRecord, number: number, current: RecipeContent) => {
    const isCurrent = revision.id === recipe.revisionId
    const open = Option.contains(compared, revision.id)
    return (
      <li key={revision.id} className="flex flex-col gap-2 py-3">
        <div className="flex items-center gap-3">
          <div className="flex flex-1 flex-col">
            <span className="text-body text-text">{words.revision(revision.number)}</span>
            <span className="text-footnote text-text-muted">{words.date(revision.createdAt)}</span>
          </div>
          {isCurrent ? (
            <span className="text-footnote font-medium text-accent">{words.current}</span>
          ) : (
            <Button
              variant="ghost"
              aria-expanded={open}
              aria-label={words.compare(revision.number)}
              onClick={() => {
                setCompared(open ? Option.none() : Option.some(revision.id))
              }}
            >
              {words.compareShort}
            </Button>
          )}
        </div>
        {open
          ? Option.match(revision.content, {
              onNone: () => <p className="text-callout text-text-muted">{words.purged}</p>,
              onSome: (content) => (
                <div className="flex flex-col gap-2">
                  <p className="text-footnote text-text-muted">{words.comparing(revision.number, number)}</p>
                  {photoChanged(revision.photo, recipe.photo) ? (
                    <PhotoChange number={revision.number} before={revision.photo} after={recipe.photo} />
                  ) : null}
                  <Lines lines={revisionLines(t, locale, content, current)} />
                  <Button
                    variant="secondary"
                    icon={RotateCcw}
                    disabled={pending}
                    onClick={() => {
                      const from = recipe.revisionId
                      const picture = photoChanged(recipe.photo, revision.photo)
                        ? [{ kind: "changed" as const, text: words.photoChanged }]
                        : []
                      restore(revision.id, () => {
                        setRestored(
                          Option.some({
                            number: revision.number,
                            from,
                            changes: [...picture, ...revisionLines(t, locale, current, content)],
                            undone: false
                          })
                        )
                      })
                    }}
                  >
                    {words.restore(revision.number)}
                  </Button>
                </div>
              )
            })
          : null}
      </li>
    )
  }

  const body = () => {
    switch (state._tag) {
      case "Loading":
        return (
          <div role="status" aria-label={t.loading} className="flex flex-col gap-3 py-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        )
      case "Failed":
        return (
          <div className="flex flex-col gap-3">
            <Problem text={failureText(t, state.error)} />
            <Button variant="secondary" onClick={reload}>
              {t.tryAgain}
            </Button>
          </div>
        )
      case "Ready": {
        const number = state.value.find((revision) => revision.id === recipe.revisionId)?.number ?? 0
        return (
          <ul className="divide-y divide-border">
            {state.value.map((revision) => entry(revision, number, recipe.content))}
          </ul>
        )
      }
    }
  }

  return (
    <div className="flex flex-col gap-3 pb-2">
      {Option.match(restored, {
        onNone: () => null,
        onSome: (done) => (
          <ChangesAppliedCard
            title={words.restored(done.number)}
            changes={done.changes}
            kindLabels={{ added: words.added, removed: words.removed, changed: words.changed }}
            undoLabel={words.undo}
            undoneLabel={words.undone}
            undone={done.undone}
            pending={pending}
            onUndo={() => {
              restore(done.from, () => {
                setRestored(Option.some({ ...done, undone: true }))
              })
            }}
          />
        )
      })}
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
      {body()}
    </div>
  )
}

export const HistorySheet = ({ open, ...props }: HistorySheetProps) => {
  const { t } = useI18n()
  return (
    <Sheet open={open} onClose={props.onClose} title={t.kitchen.history.title} closeLabel={t.close} desktop="panel">
      <History {...props} />
    </Sheet>
  )
}
