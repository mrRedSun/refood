import type { ImportJobId } from "@refood/domain"
import { Option } from "effect"
import type { ImportProgress, ImportRequest, RecipeFailure } from "../api/RecipeApi.ts"
import type { UnexpectedFailure } from "../../../api/remote.ts"

export type ImportMode = "link" | "video" | "text" | "photo"

/** Where one import stands, from the form to its end. */
export type ImportState =
  | { readonly _tag: "Editing"; readonly failure: Option.Option<RecipeFailure | UnexpectedFailure> }
  | { readonly _tag: "Starting" }
  | {
      readonly _tag: "Following"
      readonly jobId: ImportJobId
      readonly progress: Option.Option<ImportProgress>
    }
  | {
      readonly _tag: "Disconnected"
      readonly jobId: ImportJobId
      readonly progress: Option.Option<ImportProgress>
      readonly failure: RecipeFailure | UnexpectedFailure
    }

export type ImportEvent =
  | { readonly _tag: "Submitted" }
  | { readonly _tag: "Started"; readonly jobId: ImportJobId }
  | { readonly _tag: "Refused"; readonly failure: RecipeFailure | UnexpectedFailure }
  | { readonly _tag: "Progressed"; readonly progress: ImportProgress }
  | { readonly _tag: "Lost"; readonly failure: RecipeFailure | UnexpectedFailure }
  | { readonly _tag: "Reconnected" }
  | { readonly _tag: "Reset" }

export const editing: ImportState = { _tag: "Editing", failure: Option.none() }

export const followingJob = (jobId: ImportJobId): ImportState => ({
  _tag: "Following",
  jobId,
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
      return state._tag === "Disconnected" ? { _tag: "Following", jobId: state.jobId, progress: state.progress } : state
    case "Reset":
      return editing
  }
}

export const isTerminal = (progress: ImportProgress): boolean => {
  const tag = progress.stage._tag
  return tag === "Completed" || tag === "NeedsInput" || tag === "Failed"
}

export type ImportProblem = "invalidLink" | "invalidVideo" | "emptyText" | "noPhoto"

const videoHosts = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "instagram.com", "www.instagram.com"]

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
      return Option.match(
        Option.filter(httpsUrl(input.link), (url) => videoHosts.includes(url.hostname)),
        { onNone: () => "invalidVideo", onSome: (url) => ({ _tag: "Video", url: url.href }) }
      )
    case "text":
      return input.text.trim() === "" ? "emptyText" : { _tag: "Text", text: input.text.trim() }
    case "photo":
      return Option.match(input.file, {
        onNone: () => "noPhoto",
        onSome: (file) => ({ _tag: "Photo", file })
      })
  }
}
