import type { ChangeContext } from "@refood/db"
import type {
  CartDiff,
  CartPreview,
  ChatThreadId,
  DishChange,
  Locale,
  HouseholdId,
  McpScope,
  MemberId,
  PantryItemChange,
  SilpoConnectionId,
  ToolCard
} from "@refood/domain"
import { clipText } from "@refood/domain"
import { Effect, type Option, Schema } from "effect"
import { InvalidToolInput, type MissingScope, type TaintedTurnToolRefused, type ToolFailure } from "./Errors.ts"
import type { Repositories } from "./HouseholdData.ts"
import type { AfterImport } from "./ImportJobs.ts"
import type { Risk } from "./Policy.ts"

/** What a tool returns. `untrusted` says the data can carry imported or otherwise outside text. */
export interface ToolOutput {
  readonly data: Schema.Json
  readonly untrusted: boolean
  /** What the chat lays out for the Member. The model never reads it. */
  readonly cards: readonly ToolCard[]
  /** The dishes the call changed, for the Member's list beside Undo. */
  readonly changes?: readonly DishChange[]
  /** What the call did to the Pantry, for a caller that answers with it. */
  readonly pantry?: readonly PantryItemChange[]
}

/** What goes with a proposal: the cards that name its target, and what a cart change shows. */
export interface ProposalOutput {
  readonly cards: readonly ToolCard[]
  readonly cart?: CartPreview
}

/** What a running tool can reach, all of it bound to the caller. */
export interface CallContext {
  readonly memberId: MemberId
  readonly householdId: HouseholdId
  /** The language dates are put into words in. */
  readonly locale: Locale
  /** The chat thread whose turn is calling; none for an outside client and for a Member's tap. */
  readonly threadId: Option.Option<ChatThreadId>
  /** What an import started by this call does with its draft, set where the session is made. */
  readonly afterImport: AfterImport
  readonly repositories: Repositories
  /** Runs a write inside the caller's AgentCheckpoint, opening it on first use. */
  readonly change: <A, E>(effect: Effect.Effect<A, E, ChangeContext>) => Effect.Effect<A, E>
  /** For what only the arguments or stored data decide: more scopes, or a risk. */
  readonly authorize: (
    scopes: readonly McpScope[],
    risk: Risk
  ) => Effect.Effect<void, MissingScope | TaintedTurnToolRefused>
  /** Records a cart change that took effect in the caller's checkpoint, so undo can reverse it. */
  readonly recordCart: (connectionId: SilpoConnectionId, diff: CartDiff) => Effect.Effect<void>
}

export interface ToolDefinition {
  readonly name: string
  readonly description: string
  /** What refood's own chat agent reads instead, where a tool behaves differently there. */
  readonly chatDescription: string
  /** JSON Schema of the arguments, with an object root. */
  readonly inputSchema: Readonly<Record<string, unknown>>
  readonly scopes: readonly McpScope[]
  readonly readOnly: boolean
  /** Who is offered the tool: refood's own chef, outside clients, or, by default, both. */
  readonly offeredTo: "chef" | "outside" | "both"
  /** What every call risks. `mayDestroy` marks tools that decide it per call with `authorize`. */
  readonly risk: Risk | "mayDestroy"
  /** The web app can offer a refused call as a button (see `photoRefusal`). */
  readonly proposable: boolean
  /** Whether a call waits while an earlier photo is still read; a function decides it per call. */
  readonly heldAfterPhoto: boolean | ((input: unknown) => boolean)
  /**
   * For a refused call the Member may still tap: what names and shows what it would change. It fails
   * when that cannot be named, and then nothing is proposed.
   */
  readonly proposal?: (input: unknown, context: CallContext) => Effect.Effect<ProposalOutput, ToolFailure>
  readonly execute: (input: unknown, context: CallContext) => Effect.Effect<ToolOutput, ToolFailure>
}

/** A schema's JSON Schema. No object admits a key it does not name, since none is read. */
export const jsonSchemaOf = (schema: Schema.Constraint): Readonly<Record<string, unknown>> => {
  const document = Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" })
  // A struct with no fields encodes without a `type`, which MCP requires at the root.
  if (document.schema["type"] !== "object") {
    return { type: "object", properties: {}, additionalProperties: false }
  }
  return Object.keys(document.definitions).length === 0
    ? { ...document.schema }
    : { ...document.schema, $defs: document.definitions }
}

const ObjectSchema = Schema.Struct({
  type: Schema.Literal("object"),
  properties: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  required: Schema.optionalKey(Schema.Array(Schema.String)),
  additionalProperties: Schema.optionalKey(Schema.Unknown)
})
const isObjectSchema = Schema.is(ObjectSchema)

/**
 * Whether a model can be held to a schema in strict mode: every object requires all of its keys and
 * admits no other. A model held to one writes the keys in the order the schema lists them, so a key
 * it may leave out is one it can skip past and then no longer write, and it makes another up.
 */
export const strictModeHolds = (schema: unknown): boolean => {
  if (typeof schema !== "object" || schema === null) {
    return true
  }
  const closed =
    !isObjectSchema(schema) ||
    (schema.additionalProperties === false &&
      Object.keys(schema.properties ?? {}).every((key) => schema.required?.includes(key) === true))
  return closed && Object.values(schema).every(strictModeHolds)
}

export const defineTool = <S extends Schema.ConstraintDecoder<unknown>>(definition: {
  readonly name: string
  readonly description: string
  readonly chatDescription?: string
  readonly input: S
  readonly scopes: readonly McpScope[]
  readonly readOnly: boolean
  readonly risk?: ToolDefinition["risk"]
  readonly proposable?: boolean
  readonly heldAfterPhoto?: ToolDefinition["heldAfterPhoto"]
  readonly offeredTo?: ToolDefinition["offeredTo"]
  /**
   * For input a model gets wrong: a refused call names every wrong field and ends with this, which
   * says how the arguments are written.
   */
  readonly correction?: string
  readonly run: (input: S["Type"], context: CallContext) => Effect.Effect<ToolOutput, ToolFailure>
  /** `ToolDefinition.proposal`, over the decoded input. */
  readonly proposal?: (input: S["Type"], context: CallContext) => Effect.Effect<ProposalOutput, ToolFailure>
}): ToolDefinition => {
  const { correction, proposal } = definition
  const decode = Schema.decodeUnknownEffect(definition.input)
  /** A model that wrote a hundred wrong keys is told of the first few. */
  const refusedInput = (error: Schema.SchemaError) =>
    new InvalidToolInput({
      detail:
        correction === undefined ? error.message : `${clipText(error.message, 600, { ellipsis: "…" })}\n${correction}`
    })
  const parsed = (input: unknown) =>
    decode(input, { onExcessProperty: "error", errors: correction === undefined ? "first" : "all" }).pipe(
      Effect.mapError(refusedInput)
    )
  return {
    name: definition.name,
    description: definition.description,
    chatDescription: definition.chatDescription ?? definition.description,
    inputSchema: jsonSchemaOf(definition.input),
    scopes: definition.scopes,
    readOnly: definition.readOnly,
    risk: definition.risk ?? "none",
    proposable: definition.proposable ?? false,
    heldAfterPhoto: definition.heldAfterPhoto ?? false,
    offeredTo: definition.offeredTo ?? "both",
    ...(proposal === undefined
      ? {}
      : {
          proposal: (input: unknown, context: CallContext) =>
            Effect.flatMap(parsed(input), (decoded) => proposal(decoded, context))
        }),
    execute: (input, context) => Effect.flatMap(parsed(input), (decoded) => definition.run(decoded, context))
  }
}

/** Encodes a domain value as the JSON a result carries. A value that does not encode is a bug. */
export const encoded = <S extends Schema.ConstraintCodec<unknown, unknown>>(schema: S, value: S["Type"]) =>
  Schema.encodeEffect(schema)(value).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Json)), Effect.orDie)

export const trusted = (data: Schema.Json, ...cards: readonly ToolCard[]): ToolOutput => ({
  data,
  untrusted: false,
  cards
})
export const untrusted = (data: Schema.Json, ...cards: readonly ToolCard[]): ToolOutput => ({
  data,
  untrusted: true,
  cards
})
