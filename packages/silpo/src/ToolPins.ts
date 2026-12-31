import { Data } from "effect"
import { canonicalHash } from "./Canonical.ts"

/** A tool as Silpo's `tools/list` describes it. Only these fields are pinned. */
export interface ListedTool {
  readonly name: string
  readonly description?: string | undefined
  readonly inputSchema: unknown
  readonly outputSchema?: unknown
}

/**
 * An allowlisted tool whose name, description or schemas differ from the reviewed ones, or that
 * Silpo no longer lists. It stays unreachable until a person reviews the change and updates the
 * pin (ADR 0004).
 */
export class SilpoToolChanged extends Data.TaggedError("SilpoToolChanged")<{
  readonly tool: string
  readonly reason: "changed" | "missing"
}> {}

/** The hash a tool is pinned by: its name, description and both schemas, as canonical JSON. */
export const toolHash = (tool: ListedTool): string =>
  canonicalHash({
    name: tool.name,
    description: tool.description ?? null,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema ?? null
  })

/**
 * Words that mark a tool of a kind ADR 0004 excludes, whatever Silpo calls it: checkout, orders,
 * payment, gift certificates, bonus points and other loyalty value, delivery addresses and slots,
 * anything that holds or reserves, profile, order history and family. A pin whose name or
 * description matches one is refused, so adding such a tool needs a new ADR, not just a pin.
 */
const excludedWords = [
  /checkout/iu,
  /\border/iu,
  /\bpay/iu,
  /payment/iu,
  /gift/iu,
  /certificate/iu,
  /bonus/iu,
  /\bpoints?\b/iu,
  /loyalty/iu,
  /cashback/iu,
  /address/iu,
  /delivery/iu,
  /\bslot/iu,
  /reserv/iu,
  /\bhold\b/iu,
  /profile/iu,
  /history/iu,
  /family/iu,
  /promo/iu
]

/** A tool name as words: `createOrder`, `create_order` and `create-order` all read "create order". */
const asWords = (text: string): string => text.replace(/([a-z])([A-Z])/gu, "$1 $2").replace(/[_\-.:/]+/gu, " ")

/** Whether a tool looks like one of the excluded kinds, by its name or its description. */
export const isExcludedKind = (tool: Pick<ListedTool, "name" | "description">): boolean => {
  const text = `${asWords(tool.name)} ${tool.description ?? ""}`
  return excludedWords.some((word) => word.test(text))
}

/** The reviewed hash of each allowlisted tool, by its exact remote name. */
export type ToolPins = Readonly<Record<string, string>>

/** Which allowlisted tools may be called on this connection, and which are refused. */
export interface PinCheck {
  readonly usable: ReadonlySet<string>
  readonly refused: readonly SilpoToolChanged[]
}

/**
 * Checks a `tools/list` response against the pins. A tool is usable only when it is pinned and its
 * hash matches; every other listed tool is ignored, since the allowlist is closed. A pinned tool
 * that is missing or changed is refused with `SilpoToolChanged`.
 */
export const checkPins = (listed: readonly ListedTool[], pins: ToolPins): PinCheck => {
  const byName = new Map(listed.map((tool) => [tool.name, tool]))
  const usable = new Set<string>()
  const refused: SilpoToolChanged[] = []
  for (const [name, pinned] of Object.entries(pins)) {
    const tool = byName.get(name)
    if (tool === undefined) {
      refused.push(new SilpoToolChanged({ tool: name, reason: "missing" }))
    } else if (toolHash(tool) !== pinned || isExcludedKind(tool)) {
      refused.push(new SilpoToolChanged({ tool: name, reason: "changed" }))
    } else {
      usable.add(name)
    }
  }
  return { usable, refused }
}

/**
 * The allowlist: every Silpo tool refood may call, by exact remote name, with its reviewed hash.
 * It is empty until the names and hashes come from a reviewed `tools/list` response (ADR 0004,
 * issue #16): no name is guessed, so until then no Silpo tool is reachable.
 */
export const pinnedTools: ToolPins = {}
