import type { ImportJobId, ImportStage } from "@refood/domain"
import { Option } from "effect"
import type { Dictionary } from "../../../i18n/dictionary.ts"
import { splitDuration } from "../../cooking/model/duration.ts"
import {
  isFinalStage,
  type ImportError,
  type ImportProgress,
  type ImportRequest,
  type ImportsBusy,
  type PhotoRejected,
  type RecipeFailure
} from "../api/RecipeApi.ts"
import type { UnexpectedFailure } from "../../../api/remote.ts"

export type ImportMode = "link" | "video" | "text" | "photo"

export type StartFailure = RecipeFailure | ImportsBusy | PhotoRejected | UnexpectedFailure
export type FollowFailure = ImportError | UnexpectedFailure

/** Where one import stands, from the form to its end. */
export type ImportState =
  | { readonly _tag: "Editing"; readonly failure: Option.Option<StartFailure> }
  | { readonly _tag: "Starting" }
  | {
      readonly _tag: "Following"
      readonly jobId: ImportJobId
      /** Counts the times the job was asked about again, so each one listens anew. */
      readonly round: number
      readonly progress: Option.Option<ImportProgress>
    }
  | {
      readonly _tag: "Disconnected"
      readonly jobId: ImportJobId
      readonly round: number
      readonly progress: Option.Option<ImportProgress>
      readonly failure: FollowFailure
    }

export type ImportEvent =
  | { readonly _tag: "Submitted" }
  | { readonly _tag: "Started"; readonly jobId: ImportJobId }
  | { readonly _tag: "Refused"; readonly failure: StartFailure }
  | { readonly _tag: "Progressed"; readonly progress: ImportProgress }
  | { readonly _tag: "Lost"; readonly failure: FollowFailure }
  /** Listen again: after a lost connection, or after the job was given what it asked for. */
  | { readonly _tag: "Reconnected" }
  | { readonly _tag: "Reset" }

export const editing: ImportState = { _tag: "Editing", failure: Option.none() }

export const followingJob = (jobId: ImportJobId): ImportState => ({
  _tag: "Following",
  jobId,
  round: 0,
  progress: Option.none()
})

export const importReducer = (state: ImportState, event: ImportEvent): ImportState => {
  switch (event._tag) {
    case "Submitted":
      return { _tag: "Starting" }
    case "Started":
      return followingJob(event.jobId)
    case "Refused":
      return { _tag: "Editing", failure: Option.some(event.failure) }
    case "Progressed":
      return state._tag === "Following" ? { ...state, progress: Option.some(event.progress) } : state
    case "Lost":
      return state._tag === "Following" ? { ...state, _tag: "Disconnected", failure: event.failure } : state
    case "Reconnected":
      return state._tag === "Following" || state._tag === "Disconnected"
        ? { _tag: "Following", jobId: state.jobId, round: state.round + 1, progress: state.progress }
        : state
    case "Reset":
      return editing
  }
}

/** The stages a job passes on its way, in order. */
export const importStages = [
  "Validating",
  "ReadingSource",
  "Downloading",
  "SamplingFrames",
  "Extracting",
  "Grounding"
] as const

export const isTerminal = (progress: ImportProgress): boolean => isFinalStage(progress.stage)

/** Why an import stopped, with the video limit where the server named it. */
export const failureLine = (t: Dictionary, failed: Extract<ImportStage, { readonly _tag: "Failed" }>): string => {
  const line = t.kitchen.importing.failures[failed.reason]
  if (failed.maxVideoSeconds === undefined) return line
  const { hours, minutes, seconds } = splitDuration(failed.maxVideoSeconds)
  return `${line} ${t.kitchen.importing.videoLimit(t.kitchen.cooking.duration(hours, minutes, seconds))}`
}

export type ImportProblem = "invalidLink" | "invalidVideo" | "emptyText" | "noPhoto"

const videoHosts = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "instagram.com", "www.instagram.com"]

export const isVideoLink = (url: URL): boolean => videoHosts.includes(url.hostname)

const httpsUrl = (text: string): Option.Option<URL> => {
  const url = URL.parse(text.trim())
  return url?.protocol === "https:" ? Option.some(url) : Option.none()
}

/** A first check of what was typed. The server parses and guards it again. */
export const importRequest = (
  mode: ImportMode,
  input: { readonly link: string; readonly text: string; readonly file: Option.Option<Blob> }
): ImportRequest | ImportProblem => {
  switch (mode) {
    case "link":
      return Option.match(httpsUrl(input.link), {
        onNone: () => "invalidLink",
        onSome: (url) => ({ _tag: "Page", url: url.href })
      })
    case "video":
      return Option.match(Option.filter(httpsUrl(input.link), isVideoLink), {
        onNone: () => "invalidVideo",
        onSome: (url) => ({ _tag: "Video", url: url.href })
      })
    case "text":
      return input.text.trim() === "" ? "emptyText" : { _tag: "Text", text: input.text.trim() }
    case "photo":
      return Option.match(input.file, {
        onNone: () => "noPhoto",
        onSome: (file) => ({ _tag: "Photo", file })
      })
  }
}
