import { Servings, type ImportJobId, type RecipeContent, type RecipeId } from "@refood/domain"
import { Button, Check, cx, Icon, SegmentedControl, Sheet, Stepper, TextField, Upload } from "@refood/ui"
import { Option } from "effect"
import { motion } from "motion/react"
import { useCallback, useEffect, useReducer, useState } from "react"
import { useCall } from "../../../api/useCall.ts"
import { useLayout } from "../../../app/layout.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { recipeCalls } from "../api/RecipeApi.ts"
import { emptyDraft } from "../model/draft.ts"
import { dropped } from "../model/dropped.ts"
import {
  editing,
  followingJob,
  importReducer,
  importRequest,
  isTerminal,
  type ImportMode,
  type ImportProblem,
  type ImportState
} from "../model/importing.ts"
import { RecipeEditor } from "./RecipeEditor.tsx"
import { failureText, Problem } from "./shared.tsx"

export interface AddRecipeSheetProps {
  readonly open: boolean
  /** A job to resume, from the URL. */
  readonly job: Option.Option<ImportJobId>
  readonly onClose: () => void
  /** The job now being followed, or none once it is over, so the URL can keep it. */
  readonly onJob: (job: Option.Option<ImportJobId>) => void
  readonly onDone: (id: RecipeId) => void
}

const order = ["Validating", "ReadingSource", "Downloading", "SamplingFrames", "Extracting", "Grounding"] as const

/** The one question a job can be answered from here: how many the Recipe serves. */
const ServingsAnswer = ({ jobId, onAnswered }: { readonly jobId: ImportJobId; readonly onAnswered: () => void }) => {
  const { t } = useI18n()
  const call = useCall()
  const [servings, setServings] = useState(2)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<Option.Option<string>>(Option.none())
  const save = () => {
    setSaving(true)
    setError(Option.none())
    void call(recipeCalls.supplyServings(jobId, Servings.make(servings))).then((outcome) => {
      setSaving(false)
      // A job that moved on is listened to again, which shows where it is now.
      if (outcome._tag === "Ok" || (outcome._tag === "Err" && outcome.error._tag === "ImportMovedOn")) onAnswered()
      else if (outcome._tag === "Err") setError(Option.some(failureText(t, outcome.error)))
    })
  }
  return (
    <div className="flex flex-col items-center gap-3">
      <Stepper
        value={servings}
        min={1}
        max={100}
        valueLabel={t.kitchen.facts.servings(servings)}
        decreaseLabel={t.kitchen.recipe.fewer}
        increaseLabel={t.kitchen.recipe.more}
        onChange={setServings}
      />
      {Option.match(error, { onNone: () => null, onSome: (text) => <Problem text={text} /> })}
      <Button fullWidth disabled={saving} onClick={save}>
        {t.kitchen.importing.saveServings}
      </Button>
    </div>
  )
}

const Progress = ({
  state,
  onAnswered,
  onCancel,
  onReconnect,
  onReset,
  onOpen
}: {
  readonly state: Extract<ImportState, { _tag: "Following" | "Disconnected" }>
  readonly onAnswered: () => void
  readonly onCancel: () => void
  readonly onReconnect: () => void
  readonly onReset: () => void
  readonly onOpen: (id: RecipeId) => void
}) => {
  const { t } = useI18n()
  const words = t.kitchen.importing
  const stage = Option.map(state.progress, (progress) => progress.stage)
  const tag = Option.match(stage, { onNone: () => "Validating" as const, onSome: (s) => s._tag })
  const reached = order.findIndex((name) => name === tag)
  const over = Option.exists(state.progress, isTerminal)
  // A job that is gone has nothing to reconnect to or to cancel.
  const gone = state._tag === "Disconnected" && state.failure._tag === "ImportGone"
  const asksServings = Option.exists(
    state.progress,
    ({ stage: current }) => current._tag === "NeedsInput" && current.ask === "enterServings"
  )
  // A finished import usually names the Recipe it saved. One that keeps a draft, as for an outside
  // MCP client, ends without one.
  const notSaved = Option.exists(
    state.progress,
    (progress) => progress.stage._tag === "Completed" && Option.isNone(progress.recipeId)
  )

  return (
    <div className="flex flex-col gap-4 py-2">
      <div role="status" aria-live="polite" className="flex flex-col gap-1">
        <p className="text-headline text-text">{notSaved ? words.finished : words.stages[tag]}</p>
        {Option.match(stage, {
          onNone: () => null,
          onSome: (current) =>
            current._tag === "Failed" ? (
              <p className="text-callout text-danger">{words.failures[current.reason]}</p>
            ) : current._tag === "NeedsInput" ? (
              <p className="text-callout text-text-muted">{words.asks[current.ask]}</p>
            ) : null
        })}
        {notSaved ? <p className="text-callout text-text-muted">{words.notSaved}</p> : null}
      </div>
      {asksServings ? <ServingsAnswer jobId={state.jobId} onAnswered={onAnswered} /> : null}
      {over || gone ? null : (
        <ol aria-label={words.progress} className="flex flex-col gap-2">
          {order.map((name, index) => (
            <motion.li
              layout
              key={name}
              aria-current={index === reached ? "step" : undefined}
              className={cx("flex items-center gap-3 text-callout", index <= reached ? "text-text" : "text-text-muted")}
            >
              <span
                aria-hidden="true"
                className={cx(
                  "flex size-5 items-center justify-center rounded-full border",
                  index < reached ? "border-accent bg-accent text-on-accent" : "border-border-strong",
                  index === reached && "border-accent bg-accent-soft"
                )}
              >
                {index < reached ? <Icon icon={Check} size={12} /> : null}
              </span>
              {words.stages[name]}
            </motion.li>
          ))}
        </ol>
      )}
      {state._tag !== "Disconnected" ? null : gone ? (
        <Problem text={failureText(t, state.failure)} />
      ) : (
        <>
          <Problem text={`${words.connectionLost} ${failureText(t, state.failure)}`} />
          <Button onClick={onReconnect}>{words.reconnect}</Button>
        </>
      )}
      {Option.match(
        Option.flatMap(state.progress, (progress) => progress.recipeId),
        {
          onNone: () => null,
          onSome: (id) => (
            <Button
              onClick={() => {
                onOpen(id)
              }}
            >
              {words.open}
            </Button>
          )
        }
      )}
      {over || gone ? (
        <Button variant="secondary" onClick={onReset}>
          {words.another}
        </Button>
      ) : (
        <Button variant="danger" onClick={onCancel}>
          {words.cancel}
        </Button>
      )}
    </div>
  )
}

/** Adds a Recipe by hand or by import. The sheet's content lives as long as the sheet is open. */
const AddRecipe = ({ job, onJob, onDone }: Omit<AddRecipeSheetProps, "open" | "onClose">) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.importing
  const call = useCall()
  const desktop = useLayout() === "desktop"
  const [over, setOver] = useState(false)
  const [mode, setMode] = useState<ImportMode | "manual">("link")
  const [link, setLink] = useState("")
  const [text, setText] = useState("")
  const [file, setFile] = useState<Option.Option<Blob>>(Option.none())
  const [problem, setProblem] = useState<Option.Option<ImportProblem>>(Option.none())
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<Option.Option<string>>(Option.none())
  const [state, dispatch] = useReducer(
    importReducer,
    Option.match(job, { onNone: () => editing, onSome: followingJob })
  )
  const following = state._tag === "Following" ? state.jobId : undefined
  const round = state._tag === "Following" ? state.round : undefined

  useEffect(() => {
    if (following === undefined) return
    const controller = new AbortController()
    const follow = recipeCalls.followImport(following, (progress) => {
      dispatch({ _tag: "Progressed", progress })
    })
    void call(follow, controller).then((outcome) => {
      if (outcome._tag === "Err") dispatch({ _tag: "Lost", failure: outcome.error })
    })
    // Closing the sheet stops watching; the job goes on and can be resumed.
    return () => {
      controller.abort()
    }
  }, [following, round, call])

  const start = useCallback(() => {
    if (mode === "manual") return
    const request = importRequest(mode, { link, text, file })
    if (typeof request === "string") {
      setProblem(Option.some(request))
      return
    }
    dispatch({ _tag: "Submitted" })
    void call(recipeCalls.startImport(request)).then((outcome) => {
      if (outcome._tag === "Ok") {
        dispatch({ _tag: "Started", jobId: outcome.value })
        onJob(Option.some(outcome.value))
      } else if (outcome._tag === "Err") dispatch({ _tag: "Refused", failure: outcome.error })
    })
  }, [mode, link, text, file, call, onJob])

  // A recipe being typed by hand is not switched away from, and a running import takes nothing new.
  const accepting = state._tag === "Editing" && mode !== "manual"
  const take = useCallback(
    (files: readonly File[], data: string): boolean =>
      Option.match(accepting ? dropped(files, data) : Option.none(), {
        onNone: () => false,
        onSome: (found) => {
          setProblem(Option.none())
          if (found._tag === "Photo") {
            setMode("photo")
            setFile(Option.some(found.file))
          } else {
            setMode(found.mode)
            setLink(found.link)
          }
          return true
        }
      }),
    [accepting]
  )

  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      // A paste into a field is the field's own.
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
      const clipboard = event.clipboardData
      if (clipboard !== null && take([...clipboard.files], clipboard.getData("text/plain"))) event.preventDefault()
    }
    window.addEventListener("paste", paste)
    return () => {
      window.removeEventListener("paste", paste)
    }
  }, [take])

  const reset = () => {
    onJob(Option.none())
    dispatch({ _tag: "Reset" })
  }

  const save = (content: RecipeContent) => {
    setSaving(true)
    setSaveError(Option.none())
    void call(recipeCalls.create(content)).then((outcome) => {
      setSaving(false)
      if (outcome._tag === "Ok") onDone(outcome.value.id)
      else if (outcome._tag === "Err") setSaveError(Option.some(failureText(t, outcome.error)))
    })
  }

  if (state._tag === "Following" || state._tag === "Disconnected") {
    return (
      <Progress
        state={state}
        onAnswered={() => {
          dispatch({ _tag: "Reconnected" })
        }}
        onReset={reset}
        onReconnect={() => {
          dispatch({ _tag: "Reconnected" })
        }}
        onCancel={() => {
          void call(recipeCalls.cancelImport(state.jobId)).then((outcome) => {
            if (outcome._tag === "Ok") reset()
            else if (outcome._tag === "Err") dispatch({ _tag: "Lost", failure: outcome.error })
          })
        }}
        onOpen={(id) => {
          onJob(Option.none())
          onDone(id)
        }}
      />
    )
  }

  const problems: Readonly<Record<ImportProblem, string>> = {
    invalidLink: words.invalidLink,
    invalidVideo: words.invalidVideo,
    emptyText: words.emptyText,
    noPhoto: words.noPhoto
  }

  return (
    <div
      className="flex flex-col gap-4 pb-2"
      onDragOver={(event) => {
        if (!accepting) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={(event) => {
        // Moving between the form's own children does not leave it.
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOver(false)
      }}
      onDrop={(event) => {
        setOver(false)
        if (!accepting) return
        event.preventDefault()
        const data = event.dataTransfer
        take([...data.files], data.getData("text/uri-list") || data.getData("text/plain"))
      }}
    >
      {desktop && accepting ? (
        <p
          className={cx(
            "flex items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-6 text-center text-callout transition-colors",
            over ? "border-accent bg-accent-soft text-on-accent-soft" : "border-border-strong text-text-muted"
          )}
        >
          <Icon icon={Upload} size={20} />
          {words.drop}
        </p>
      ) : null}
      <SegmentedControl
        label={words.modeLabel}
        value={mode}
        options={(["link", "video", "text", "photo", "manual"] as const).map((value) => ({
          value,
          label: words.modes[value]
        }))}
        onChange={(next) => {
          setMode(next)
          setProblem(Option.none())
        }}
      />
      {mode === "manual" ? (
        <>
          {Option.match(saveError, { onNone: () => null, onSome: (message) => <Problem text={message} /> })}
          <RecipeEditor initial={emptyDraft(locale)} saving={saving} onSave={save} />
        </>
      ) : (
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            start()
          }}
        >
          {mode === "link" || mode === "video" ? (
            <TextField
              type="url"
              label={mode === "link" ? words.linkLabel : words.videoLabel}
              value={link}
              onValueChange={(value) => {
                setLink(value)
                setProblem(Option.none())
              }}
            />
          ) : null}
          {mode === "text" ? (
            <label className="flex flex-col gap-1.5 text-footnote font-medium text-text-muted">
              {words.textLabel}
              <textarea
                rows={8}
                maxLength={50_000}
                className="rounded-md bg-surface-muted px-4 py-3 text-body text-text"
                value={text}
                onChange={(event) => {
                  setText(event.target.value)
                  setProblem(Option.none())
                }}
              />
            </label>
          ) : null}
          {mode === "photo" ? (
            <label className="flex flex-col gap-2 text-footnote font-medium text-text-muted">
              {words.photoLabel}
              {Option.match(file, {
                // A dropped or pasted photo is not in the file input, so its name is shown here.
                onNone: () => null,
                onSome: (chosen) =>
                  chosen instanceof File ? <span className="text-callout text-text">{chosen.name}</span> : null
              })}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="min-h-11 text-callout text-text"
                onChange={(event) => {
                  setFile(Option.fromUndefinedOr(event.target.files?.[0]))
                  setProblem(Option.none())
                }}
              />
            </label>
          ) : null}
          {Option.match(problem, { onNone: () => null, onSome: (p) => <Problem text={problems[p]} /> })}
          {state._tag === "Editing"
            ? Option.match(state.failure, {
                onNone: () => null,
                onSome: (failure) => <Problem text={failureText(t, failure)} />
              })
            : null}
          <Button type="submit" size="lg" fullWidth disabled={state._tag === "Starting"}>
            {words.start}
          </Button>
        </form>
      )}
    </div>
  )
}

export const AddRecipeSheet = ({ open, onClose, ...rest }: AddRecipeSheetProps) => {
  const { t } = useI18n()
  return (
    <Sheet open={open} onClose={onClose} title={t.kitchen.importing.title} closeLabel={t.close} wide>
      <AddRecipe {...rest} />
    </Sheet>
  )
}
