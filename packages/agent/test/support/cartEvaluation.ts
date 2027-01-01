import { packSize, ToolCard } from "@refood/domain"
import { silpoToolsWith, type ToolDefinition } from "@refood/mcp-server"
import { Clock, Duration, Effect, Layer, Logger, Option, References, Schema, Stream } from "effect"
import type { LanguageModel } from "effect/ai"
import { AgentRuntime, defaultTurnLimits, type TurnLimits } from "../../src/index.ts"
import { fakeThreads, owner, threadId, world } from "../fakes.ts"
import { type MadeUpShop, madeUpShop, toolSurface, weekOfIngredients } from "./madeUpSilpo.ts"

// Asks the real chef to fill a cart with a week's shopping over a made-up Silpo, and measures how
// long it takes, how many calls and tokens, and what ends up in the cart. The model is the caller's.

/** The search as it was before it took many queries: one query, ten products with every field. */
const oneByOne = (shop: MadeUpShop): ToolDefinition => {
  const Input = Schema.Struct({ query: Schema.String, limit: Schema.optionalKey(Schema.Int) })
  return {
    name: "silpo_search_products",
    description: "Searches Silpo's products.",
    chatDescription:
      "Searches Silpo's products at the active cart's branch. Returns id, title, slug, price, displayPrice, displayRatio, weighted, step, stock, inStock, companyId, branchId and packSize.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" }, limit: { type: "integer" } },
      required: ["query"]
    },
    scopes: ["silpo:cart"],
    // Said to change something so that the loop runs one search after another, as it did then.
    readOnly: false,
    offeredTo: "both",
    risk: "none",
    proposable: false,
    heldAfterPhoto: false,
    execute: (input) =>
      Effect.gen(function* () {
        const { limit, query } = yield* Effect.orDie(Schema.decodeUnknownEffect(Input)(input))
        const { found } = yield* Effect.orDie(
          shop.withSession(owner, (session) => session.searchProducts(query, limit ?? 10))
        )
        const products = found.map((product) => ({
          ...product,
          ...Option.match(packSize(product.displayRatio ?? ""), {
            onNone: () => ({}),
            onSome: (pack) => ({ packSize: pack })
          })
        }))
        const data = yield* Effect.orDie(Schema.decodeUnknownEffect(Schema.Json)(products))
        return {
          data,
          untrusted: true,
          cards: [
            ToolCard.cases.Products.make({
              query,
              products: products.map(({ id, ...product }) => ({ productId: id, ...product }))
            })
          ]
        }
      })
  }
}

export type Variant = "batch" | "oneByOne" | "limit"

const names: Readonly<Record<Variant, string>> = {
  batch: "After: search in batches",
  oneByOne: "Before: one search per call",
  limit: "At a limit of 2 tool calls, then “продовжуй”"
}

const Ended = Schema.Tuple([Schema.Literal("A model call ends"), Schema.Struct({ tokens: Schema.Number })])
const Stopped = Schema.Tuple([Schema.Literal("An agent turn stopped"), Schema.Struct({ detail: Schema.String })])

export const request = `Поклади в мій кошик Сільпо все з цього списку на тиждень:\n${weekOfIngredients
  .map(([food, amount]) => `- ${food}: ${amount}`)
  .join("\n")}`

const surfaceOf = (variant: Variant, shop: MadeUpShop) =>
  Layer.unwrap(
    Effect.map(silpoToolsWith(shop.withSession), (tools) =>
      toolSurface(
        variant === "oneByOne"
          ? [oneByOne(shop), ...tools.filter((tool) => tool.name !== "silpo_search_products")]
          : tools
      )
    )
  )

export const evaluateCart = <R>(
  model: Layer.Layer<LanguageModel.LanguageModel, never, R>,
  variant: Variant,
  options: { readonly latency: Duration.Duration; readonly patience: Duration.Duration }
) =>
  Effect.gen(function* () {
    const shop = madeUpShop(options.latency)
    const threads = fakeThreads()
    const built = Layer.succeedContext(yield* Layer.build(model))
    const lines = [names[variant]]

    const turn = (message: string, limits: Partial<TurnLimits>) =>
      Effect.gen(function* () {
        let modelCalls = 0
        let tokens = 0
        let outcome = `gave up after ${String(Duration.toSeconds(options.patience))} s`
        let reply = ""
        const tools: string[] = []
        const logger = Logger.make(({ message: logged }) => {
          const ended = Schema.decodeUnknownOption(Ended)(logged)
          if (Option.isSome(ended)) {
            modelCalls += 1
            tokens += ended.value[1].tokens
          }
          const stopped = Schema.decodeUnknownOption(Stopped)(logged)
          if (Option.isSome(stopped)) {
            outcome = `failed (${stopped.value[1].detail})`
          }
        })
        const { layer } = world({
          model: { layer: built, asked: [] },
          mcp: surfaceOf(variant, shop),
          threads,
          limits: { ...defaultTurnLimits, ...limits }
        })
        const started = yield* Clock.currentTimeMillis
        yield* Effect.flatMap(AgentRuntime, (runtime) =>
          Stream.runForEach(runtime.run({ viewer: owner, threadId, message, locale: "uk" }), (event) =>
            Effect.sync(() => {
              if (event._tag === "TextDelta") reply += event.text
              else if (event._tag === "ToolFinished") tools.push(`${event.tool}:${event.outcome}`)
              else if (event._tag === "Done") outcome = "done"
            })
          )
        ).pipe(
          Effect.provide(layer),
          Effect.timeoutOption(options.patience),
          Effect.provide(Logger.layer([logger])),
          Effect.provideService(References.MinimumLogLevel, "Debug")
        )
        const seconds = ((yield* Clock.currentTimeMillis) - started) / 1000
        lines.push(
          `  ${outcome} in ${seconds.toFixed(0)} s: ${String(modelCalls)} model calls, ${String(tools.length)} tool calls, ${String(tokens)} tokens`,
          `  cart: ${String(shop.cart.size)} of ${String(weekOfIngredients.length)} products; Silpo was searched ${String(shop.requests.searches)} times and written ${String(shop.requests.writes)} times`,
          `  tools: ${tools.map((tool) => tool.replace("silpo_", "")).join(", ")}`,
          `  reply:\n${reply.replaceAll(/^/gmu, "    ")}`
        )
      })

    if (variant === "limit") {
      yield* turn(request, { maxToolCalls: 2 })
      yield* turn("продовжуй", {})
    } else {
      yield* turn(request, {})
    }
    return lines.join("\n")
  }).pipe(Effect.scoped)
