import type { CartUndo, UndoStanding, UndoView } from "@refood/domain"
import { Option } from "effect"
import type { UndoError } from "../../api/planApi.ts"
import type { Outcome } from "../../api/remote.ts"

/** `changedSince` is known before a tap, from a thread read back; `conflict` is what a tap found. */
export type UndoFailure = "conflict" | "changedSince" | "expired" | "stillRunning" | "unreachable"

/** What is left to say about the Silpo cart after the plan or list was restored. */
export type CartOutcome = "restored" | "partly" | "notRestored"

export type UndoState =
  | { readonly _tag: "Ready" }
  | { readonly _tag: "Pending" }
  | { readonly _tag: "Undone"; readonly cart: Option.Option<CartOutcome> }
  | { readonly _tag: "Failed"; readonly reason: UndoFailure }

export const readyToUndo: UndoState = { _tag: "Ready" }

export const cartOutcome = (cart: CartUndo): CartOutcome => {
  switch (cart._tag) {
    case "Reversed":
      return cart.notRestored.length === 0 ? "restored" : "partly"
    case "NotReversed":
      return "notRestored"
  }
}

/** Where the Undo of a change kept with a thread stands, as the thread was read back. */
export const undoStateOfStanding = (standing: UndoStanding): UndoState => {
  switch (standing) {
    case "ready":
      return readyToUndo
    case "undone":
      return { _tag: "Undone", cart: Option.none() }
    case "changedSince":
      return { _tag: "Failed", reason: "changedSince" }
    case "expired":
      return { _tag: "Failed", reason: "expired" }
  }
}

/** Where an undo call leaves the button that made it. An interrupted call can be made again. */
export const undoStateOf = (outcome: Outcome<UndoView, UndoError>): UndoState => {
  if (outcome._tag === "Interrupted") return readyToUndo
  if (outcome._tag === "Ok") return { _tag: "Undone", cart: Option.map(outcome.value.cart, cartOutcome) }
  const failed = (reason: UndoFailure): UndoState => ({ _tag: "Failed", reason })
  switch (outcome.error._tag) {
    case "UndoConflict":
      return failed("conflict")
    case "UndoExpired":
      return failed("expired")
    case "CheckpointNotUndoable":
      // Already undone, by another tab or the bot, is what the Member asked for.
      return outcome.error.state === "Undone" ? { _tag: "Undone", cart: Option.none() } : failed("stillRunning")
    case "SignInRequired":
    case "HouseholdRequired":
    case "CheckpointNotFound":
    case "ApiUnavailable":
    case "UnexpectedFailure":
      return failed("unreachable")
  }
}
