import type { McpScope } from "@refood/domain"
import { Option } from "effect"
import { MissingScope, TaintedTurnToolRefused } from "./Errors.ts"

/** What a call can harm: nothing lasting, data it removes or overwrites, or the Household's memory. */
export type Risk = "none" | "destructive" | "memory"

/**
 * Who is asking. An outside client is bounded by its token's scopes. The built-in agent acts for a
 * signed-in Member and is bounded by what its turn has read.
 */
export type Principal =
  | { readonly _tag: "External"; readonly scopes: readonly McpScope[] }
  | { readonly _tag: "Agent"; readonly tainted: boolean }

/**
 * Whether a call may go ahead (docs/ARCHITECTURE.md, "Untrusted content in turns"). Outside
 * clients cannot be marked, so anything risky needs `refood:destructive` on top of its scopes.
 */
export const refusal = (
  principal: Principal,
  tool: string,
  required: readonly McpScope[],
  risk: Risk
): Option.Option<MissingScope | TaintedTurnToolRefused> => {
  switch (principal._tag) {
    case "External": {
      const needed: readonly McpScope[] = risk === "none" ? required : [...required, "refood:destructive"]
      const missing = needed.filter((scope) => !principal.scopes.includes(scope))
      return missing.length > 0 ? Option.some(new MissingScope({ scopes: missing })) : Option.none()
    }
    case "Agent":
      return principal.tainted && risk !== "none" ? Option.some(new TaintedTurnToolRefused({ tool })) : Option.none()
  }
}
