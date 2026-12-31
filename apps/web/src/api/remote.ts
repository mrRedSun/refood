import { Cause, Data, Exit, Option } from "effect"

/** A failure nobody planned for: a defect in the app or a broken invariant. The view still offers a retry. */
export class UnexpectedFailure extends Data.TaggedError("UnexpectedFailure")<{ readonly cause: unknown }> {}

/** Data a view asked the api for, as one union the view renders case by case. */
export type Remote<A, E> =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Failed"; readonly error: E }
  | { readonly _tag: "Ready"; readonly value: A }

export const loading = { _tag: "Loading" } as const

export type RemoteAction<A, E> =
  | { readonly _tag: "Started" }
  | { readonly _tag: "Succeeded"; readonly value: A }
  | { readonly _tag: "Failed"; readonly error: E }

/**
 * A retry shows Loading again after a failure, but keeps what is on screen while it refreshes data that
 * was already there. A result always replaces what was before.
 */
export const remoteReducer = <A, E>(state: Remote<A, E>, action: RemoteAction<A, E>): Remote<A, E> => {
  switch (action._tag) {
    case "Started":
      return state._tag === "Ready" ? state : loading
    case "Succeeded":
      return { _tag: "Ready", value: action.value }
    case "Failed":
      return { _tag: "Failed", error: action.error }
  }
}

/** How a run of an Effect ended, as a view cares: a value, an error to show, or nothing (it was interrupted). */
export type Outcome<A, E> =
  | { readonly _tag: "Ok"; readonly value: A }
  | { readonly _tag: "Err"; readonly error: E | UnexpectedFailure }
  | { readonly _tag: "Interrupted" }

export const outcomeOf = <A, E>(exit: Exit.Exit<A, E>): Outcome<A, E> => {
  if (Exit.isSuccess(exit)) return { _tag: "Ok", value: exit.value }
  if (Cause.hasInterruptsOnly(exit.cause)) return { _tag: "Interrupted" }
  return Option.match(Cause.findErrorOption(exit.cause), {
    onSome: (error): Outcome<A, E> => ({ _tag: "Err", error }),
    onNone: () => ({ _tag: "Err", error: new UnexpectedFailure({ cause: Cause.squash(exit.cause) }) })
  })
}
