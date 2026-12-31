import {
  HouseholdName,
  type CreatedInvite,
  type HouseholdView,
  type MemberId,
  type MemberProfile
} from "@refood/domain"
import { Option, Schema } from "effect"
import type { Remote } from "../api/remote.ts"

/** What Profile shows for the Household. */
export type HouseholdSection =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Failed"; readonly signInRequired: boolean }
  | { readonly _tag: "None" }
  | { readonly _tag: "Ready"; readonly view: HouseholdView }

export const householdSection = (
  remote: Remote<
    Option.Option<HouseholdView>,
    { readonly _tag: "SignInRequired" | "ApiUnavailable" | "UnexpectedFailure" }
  >
): HouseholdSection => {
  switch (remote._tag) {
    case "Loading":
      return { _tag: "Loading" }
    case "Failed":
      return { _tag: "Failed", signInRequired: remote.error._tag === "SignInRequired" }
    case "Ready":
      return Option.match(remote.value, {
        onNone: (): HouseholdSection => ({ _tag: "None" }),
        onSome: (view): HouseholdSection => ({ _tag: "Ready", view })
      })
  }
}

/** The signed-in Member first, then the others by name as the locale sorts them. */
export const orderMembers = (
  members: readonly MemberProfile[],
  me: MemberId,
  locale: string
): readonly MemberProfile[] => {
  const collator = new Intl.Collator(locale)
  return [...members].sort((left, right) => {
    if (left.id === me) return -1
    if (right.id === me) return 1
    return collator.compare(left.displayName, right.displayName)
  })
}

const decodeName = Schema.decodeUnknownOption(HouseholdName)

/** A Household name as the api will accept it, trimmed, or none while it is blank or too long. */
export const parseHouseholdName = (raw: string): Option.Option<string> => decodeName(raw)

/** The invite sheet: whether it shows, and what it holds. Content stays while the sheet slides away. */
export interface InviteSheet {
  readonly open: boolean
  readonly status:
    | { readonly _tag: "Creating" }
    | { readonly _tag: "Failed" }
    | { readonly _tag: "Ready"; readonly created: CreatedInvite }
}

export type InviteAction =
  | { readonly _tag: "Requested" }
  | { readonly _tag: "Created"; readonly created: CreatedInvite }
  | { readonly _tag: "Failed" }
  | { readonly _tag: "Closed" }

export const closedInviteSheet: InviteSheet = { open: false, status: { _tag: "Creating" } }

/** An answer that arrives after the Member closed the sheet is dropped, so it never reopens by itself. */
export const inviteReducer = (state: InviteSheet, action: InviteAction): InviteSheet => {
  switch (action._tag) {
    case "Requested":
      return { open: true, status: { _tag: "Creating" } }
    case "Created":
      return state.open ? { open: true, status: { _tag: "Ready", created: action.created } } : state
    case "Failed":
      return state.open ? { open: true, status: { _tag: "Failed" } } : state
    case "Closed":
      return { ...state, open: false }
  }
}
