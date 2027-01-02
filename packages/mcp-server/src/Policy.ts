import type { McpScope } from "@refood/domain"
import { Option } from "effect"
import { MissingScope, PhotoTurnToolRefused, TaintedTurnToolRefused } from "./Errors.ts"

/**
 * What a call can harm: nothing lasting, data it removes or overwrites, the Household's memory, its
 * privacy, by sending a request to an address the caller chose, or its Recipes, by keeping as one
 * what the chef wrote while reading outside text.
 */
export type Risk = "none" | "destructive" | "memory" | "egress" | "adopt"

/**
 * The risks an outside client needs `refood:destructive` for. It chooses its own addresses, so
 * `egress` only matters to the agent, whose turn outside text can steer.
 */
export const needsDestructiveScope: Readonly<Record<Risk, boolean>> = {
  none: false,
  destructive: true,
  memory: true,
  egress: false,
  adopt: false
}

/**
 * Who is asking. An outside client is bounded by its token's scopes. The built-in agent acts for a
 * signed-in Member and is bounded by what its turn has read.
 */
export type Principal =
  | { readonly _tag: "External"; readonly scopes: readonly McpScope[] }
  | { readonly _tag: "Agent"; readonly tainted: boolean }

/**
 * Whether a call may go ahead (docs/ARCHITECTURE.md, "Untrusted content in turns"). Outside
 * clients cannot be marked, so changing or removing things needs `refood:destructive` on top of
 * their scopes.
 */
export const refusal = (
  principal: Principal,
  tool: string,
  required: readonly McpScope[],
  risk: Risk
): Option.Option<MissingScope | TaintedTurnToolRefused> => {
  switch (principal._tag) {
    case "External": {
      const needed: readonly McpScope[] = needsDestructiveScope[risk] ? [...required, "refood:destructive"] : required
      const missing = needed.filter((scope) => !principal.scopes.includes(scope))
      return missing.length > 0 ? Option.some(new MissingScope({ scopes: missing })) : Option.none()
    }
    case "Agent":
      return principal.tainted && risk !== "none" ? Option.some(new TaintedTurnToolRefused({ tool })) : Option.none()
  }
}

/**
 * Which photos the turn looks at: none, those of an earlier message, or those just sent with this
 * one.
 */
export type PhotosSeen = "none" | "earlier" | "new"

/** What a tool says of itself to the rule for photos. */
export interface PhotoStanding {
  readonly name: string
  readonly readOnly: boolean
  /** The web app can put the call on a button that names what it changes. */
  readonly proposable: boolean
  /** Writes what a photo is likely to be about, so it waits for a tap while any photo is read. */
  readonly heldAfterPhoto: boolean | ((input: unknown) => boolean)
}

/**
 * Whether the photos a turn looks at hold a call back, on top of the rules of a marked turn. Text in
 * a photo is outside content, and what is in a photo is a guess until a Member agrees: in the turn
 * that receives photos nothing changes without a tap, and while an earlier photo is still read,
 * neither does the Pantry or the cart.
 */
export const photoRefusal = (
  photos: PhotosSeen,
  { heldAfterPhoto, name, proposable, readOnly }: PhotoStanding,
  input: unknown
): Option.Option<TaintedTurnToolRefused | PhotoTurnToolRefused> => {
  const waits = typeof heldAfterPhoto === "function" ? heldAfterPhoto(input) : heldAfterPhoto
  const held = photos === "new" ? !readOnly : photos === "earlier" && waits
  if (!held) {
    return Option.none()
  }
  return Option.some(proposable ? new TaintedTurnToolRefused({ tool: name }) : new PhotoTurnToolRefused({ tool: name }))
}
