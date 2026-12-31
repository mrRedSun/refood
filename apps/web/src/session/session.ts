import type { SignedInMember } from "@refood/domain"
import type { Remote } from "../api/remote.ts"

/** Where the visitor stands, which decides between the sign-in screen and the app. */
export type SessionView =
  | { readonly _tag: "Checking" }
  | { readonly _tag: "SignedOut" }
  | { readonly _tag: "Unreachable" }
  | { readonly _tag: "SignedIn"; readonly member: SignedInMember }

/** The session from the answer to `GET /api/auth/me`, and whether this page has since signed out. */
export const sessionView = (
  me: Remote<SignedInMember, { readonly _tag: "SignInRequired" | "ApiUnavailable" | "UnexpectedFailure" }>,
  signedOutHere: boolean
): SessionView => {
  if (signedOutHere) return { _tag: "SignedOut" }
  switch (me._tag) {
    case "Loading":
      return { _tag: "Checking" }
    case "Ready":
      return { _tag: "SignedIn", member: me.value }
    case "Failed":
      switch (me.error._tag) {
        case "SignInRequired":
          return { _tag: "SignedOut" }
        case "ApiUnavailable":
        case "UnexpectedFailure":
          return { _tag: "Unreachable" }
      }
  }
}

/**
 * The page to come back to after signing in, as the api's sign-in route takes it in `returnTo`: a path
 * on this origin, or the start page. The api checks it again.
 */
export const returnToFor = (href: string): string => (href.startsWith("/") && !href.startsWith("//") ? href : "/")
