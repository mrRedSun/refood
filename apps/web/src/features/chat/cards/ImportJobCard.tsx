import type { ImportJobId, RecipeId } from "@refood/domain"
import { cx } from "@refood/ui"
import { Link } from "@tanstack/react-router"
import { Option } from "effect"
import { useMemo } from "react"
import { useRemote } from "../../../api/useRemote.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { recipeCalls } from "../../recipes/api/RecipeApi.ts"
import { failureLine, followingJob, importStages, type ImportState } from "../../recipes/model/importing.ts"
import { useMinutesText } from "../../recipes/parts/Facts.tsx"
import { useImport } from "../../recipes/views/useImport.ts"
import { DishThumb } from "./DishThumb.tsx"
import { actionStyle, CardLink, CardSection } from "./Section.tsx"

/** The Recipe the job made, as a row that opens it. */
const Made = ({ id }: { readonly id: RecipeId }) => {
  const { t } = useI18n()
  const minutes = useMinutesText()
  const query = useMemo(() => recipeCalls.get(id), [id])
  const { state, reload } = useRemote(query)
  switch (state._tag) {
    case "Loading":
      return (
        <p role="status" className="flex min-h-18 items-center text-callout text-text-muted">
          {t.loading}
        </p>
      )
    case "Failed":
      return (
        <p role="alert" className="flex min-h-18 flex-wrap items-center gap-x-3 text-callout text-text-muted">
          {state.error._tag === "RecipeGone" ? t.chatCards.imports.recipeGone : t.chatCards.imports.recipeUnread}
          {state.error._tag === "RecipeGone" ? null : (
            <button type="button" className={actionStyle} onClick={reload}>
              {t.tryAgain}
            </button>
          )}
        </p>
      )
    case "Ready": {
      const { content, photo } = state.value
      return (
        <Link
          to="/recipes/$recipeId"
          params={{ recipeId: id }}
          className="group flex min-h-18 items-center gap-3 py-1.5"
        >
          <DishThumb
            title={content.title}
            photo={Option.map(photo, (found) => found.thumbnailUrl)}
            className="size-15"
          />
          <span className="flex min-w-0 flex-col">
            <span className="line-clamp-2 text-body font-semibold break-words text-text group-hover:underline dense:text-callout">
              {content.title}
            </span>
            <span className="text-footnote text-text-muted tabular-nums">
              {content.totalMinutes === undefined
                ? t.kitchen.facts.servings(content.servings)
                : minutes(content.totalMinutes)}
            </span>
          </span>
        </Link>
      )
    }
  }
}

type Followed = Extract<ImportState, { readonly _tag: "Following" | "Disconnected" }>

const Standing = ({ state, reconnect }: { readonly state: Followed; readonly reconnect: () => void }) => {
  const { t } = useI18n()
  const words = t.kitchen.importing
  const jobId: ImportJobId = state.jobId
  const stage = Option.getOrUndefined(Option.map(state.progress, (progress) => progress.stage))
  const toImport = (label: string) => <CardLink to="/recipes" search={{ job: jobId }} label={label} />

  if (state._tag === "Disconnected") {
    return state.failure._tag === "ImportGone" ? (
      <p className="flex min-h-18 items-center text-callout text-text-muted">{t.chatCards.imports.gone}</p>
    ) : (
      <div role="alert" className="flex min-h-18 flex-col items-start justify-center">
        <p className="text-callout text-danger">{words.connectionLost}</p>
        <button type="button" className={actionStyle} onClick={reconnect}>
          {words.reconnect}
        </button>
      </div>
    )
  }

  switch (stage?._tag) {
    case "Completed":
      return Option.match(
        Option.flatMap(state.progress, (progress) => progress.recipeId),
        {
          onNone: () => (
            <p role="status" className="flex min-h-18 items-center text-callout text-text-muted">
              {words.notSaved}
            </p>
          ),
          onSome: (id) => <Made id={id} />
        }
      )
    case "Failed":
      return (
        <div role="status" className="flex min-h-18 flex-col items-start justify-center">
          <p className="text-callout text-danger">{failureLine(t, stage)}</p>
          {toImport(words.another)}
        </div>
      )
    case "NeedsInput":
      return (
        <div role="status" className="flex min-h-18 flex-col items-start justify-center">
          <p className="text-callout text-text">{words.asks[stage.ask]}</p>
          {toImport(t.kitchen.library.resumeImport)}
        </div>
      )
    // Every stage on the way, and the moment before the first one is heard.
    case undefined:
    case "Validating":
    case "ReadingSource":
    case "Downloading":
    case "SamplingFrames":
    case "Extracting":
    case "Grounding": {
      const reached = Math.max(
        0,
        importStages.findIndex((name) => name === stage?._tag)
      )
      return (
        <div className="flex min-h-18 flex-col justify-center gap-1">
          <p role="status" className="text-callout text-text">
            {words.stages[stage?._tag ?? "Validating"]}
          </p>
          <span aria-hidden="true" className="flex max-w-sm gap-1">
            {importStages.map((name, index) => (
              <span
                key={name}
                className={cx(
                  "h-1 flex-1 rounded-full transition-colors",
                  index < reached && "bg-accent",
                  index === reached && "animate-shimmer bg-accent motion-reduce:animate-none",
                  index > reached && "bg-surface-muted"
                )}
              />
            ))}
          </span>
          {toImport(t.kitchen.library.resumeImport)}
        </div>
      )
    }
  }
}

/** An import the chef started: its progress as it happens, then the Recipe or what went wrong. */
export const ImportJobCard = ({ jobId }: { readonly jobId: ImportJobId }) => {
  const { t } = useI18n()
  const [state, dispatch] = useImport(followingJob(jobId))
  return (
    <CardSection title={t.chatCards.imports.title} className="max-w-2xl">
      {state._tag === "Following" || state._tag === "Disconnected" ? (
        <Standing
          state={state}
          reconnect={() => {
            dispatch({ _tag: "Reconnected" })
          }}
        />
      ) : null}
    </CardSection>
  )
}
