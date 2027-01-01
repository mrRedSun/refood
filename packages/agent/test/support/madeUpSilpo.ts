import { AgentCheckpointId, diffCart, SilpoConnectionId, SilpoProductId } from "@refood/domain"
import {
  McpTools,
  memoryPantry,
  refusal,
  type Repositories,
  silpoToolsWith,
  type ToolDefinition,
  type ToolResult,
  unrecorded,
  untrustedMarker
} from "@refood/mcp-server"
import { Duration, Effect, Layer, Option } from "effect"
import { householdId, owner } from "../fakes.ts"
import { unusedRepositories } from "./unusedRepositories.ts"

// A made-up Silpo behind refood's own Silpo tools: an invented catalogue and one cart in memory. It
// reaches no account and no network.

/** A week's shopping: what to search for, and how much is wanted. */
export const weekOfIngredients: readonly (readonly [string, string])[] = [
  ["куряче філе", "1,2 кг"],
  ["яловичий фарш", "700 г"],
  ["свинина", "800 г"],
  ["лосось", "400 г"],
  ["яйця", "20 шт"],
  ["молоко", "2 л"],
  ["кефір", "1 л"],
  ["сметана", "400 г"],
  ["вершкове масло", "400 г"],
  ["твердий сир", "300 г"],
  ["кисломолочний сир", "600 г"],
  ["йогурт грецький", "500 г"],
  ["гречка", "800 г"],
  ["рис", "600 г"],
  ["макарони", "500 г"],
  ["вівсяні пластівці", "400 г"],
  ["борошно", "500 г"],
  ["хліб", "2 буханки"],
  ["картопля", "2 кг"],
  ["цибуля", "1 кг"],
  ["морква", "1 кг"],
  ["буряк", "600 г"],
  ["капуста", "1 кг"],
  ["помідори", "1 кг"],
  ["огірки", "800 г"],
  ["перець солодкий", "600 г"],
  ["кабачок", "700 г"],
  ["гриби печериці", "500 г"],
  ["часник", "100 г"],
  ["лимон", "3 шт"],
  ["яблука", "1,5 кг"],
  ["банани", "1 кг"],
  ["оливкова олія", "500 мл"],
  ["томатна паста", "200 г"],
  ["квасоля консервована", "800 г"]
]

const variants = [
  { brand: "Ферма", pack: "400г", price: 62 },
  { brand: "Своя лінія", pack: "900г", price: 99 },
  { brand: "Ранок", pack: "500г", price: 74 },
  { brand: "Добрий дім", pack: "1кг", price: 128 },
  { brand: "Сезон", pack: "200г", price: 39 },
  { brand: "Лан", pack: "350г", price: 55 },
  { brand: "Еко", pack: "450г", price: 88 },
  { brand: "Поле", pack: "800г", price: 104 },
  { brand: "Смак", pack: "300г", price: 47 },
  { brand: "Гурман", pack: "250г", price: 121 }
]

const uuid = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, "0")}`

export const productId = (food: number, variant = 0) => SilpoProductId.make(uuid(food * 100 + variant + 1))

const catalogue = weekOfIngredients.map(([food], index) =>
  variants.map(({ brand, pack, price }, variant) => ({
    id: productId(index, variant),
    title: `${food.charAt(0).toUpperCase()}${food.slice(1)} «${brand}» ${pack}`,
    slug: `product-${String(index)}-${String(variant)}`,
    price,
    displayPrice: price,
    oldPrice: variant === 1 ? price + 20 : null,
    unit: pack,
    displayRatio: pack,
    weighted: false,
    step: 1,
    stock: 30,
    inStock: true,
    companyId: uuid(9001),
    branchId: uuid(9002),
    image: `https://images.example.org/products/${String(index)}/${String(variant)}/large.png`,
    specialPrices: null,
    externalProductId: index * 100 + variant
  }))
)

const stem = (text: string) => text.toLowerCase().slice(0, 4)

/** The products of the food whose name shares a word with the query. */
const search = (query: string, limit: number) => {
  const words = query.toLowerCase().split(/\s+/u).map(stem)
  const score = ([food]: readonly [string, string]) =>
    food.split(" ").filter((word) => words.includes(stem(word))).length
  const scores = weekOfIngredients.map(score)
  const best = Math.max(...scores)
  return best === 0 ? [] : (catalogue[scores.indexOf(best)] ?? []).slice(0, limit)
}

type WithSession = Parameters<typeof silpoToolsWith>[0]
type Session = Parameters<Parameters<WithSession>[1]>[0]

/** The cart, and the sessions over it. Each request and each new session takes `latency`. */
export const madeUpShop = (latency: Duration.Duration = Duration.zero) => {
  const cart = new Map<SilpoProductId, number>()
  const requests = { searches: 0, writes: 0 }
  const answer = <A>(value: () => A) => Effect.delay(Effect.sync(value), latency)
  const session: Session = {
    connectionId: SilpoConnectionId.make(uuid(9000)),
    searchProducts: (query, limit) =>
      answer(() => {
        requests.searches += 1
        return { found: search(query, limit), slotPassed: false }
      }),
    searchProductsBatch: (queries, limit) =>
      answer(() => {
        requests.searches += 1
        return { found: queries.map((query) => search(query, limit)), slotPassed: false }
      }),
    productDetails: () => Effect.die("The made-up Silpo has no details"),
    readCart: answer(() => new Map(cart)),
    readCartLines: answer(() => Array.from(cart, ([productId, quantity]) => ({ productId, quantity }))),
    applyCartChanges: (wanted, _meta, mode) =>
      answer(() => {
        requests.writes += 1
        const before = new Map(cart)
        for (const [id, quantity] of wanted) {
          const next = mode === "atLeast" ? Math.max(quantity, before.get(id) ?? 0) : quantity
          if (next > 0) cart.set(id, next)
          else cart.delete(id)
        }
        return { changed: diffCart(before, cart), notApplied: [], verified: true }
      }),
    undoCartChanges: () => Effect.die("The made-up Silpo does not undo")
  }
  const withSession: WithSession = (_actor, use) => Effect.scoped(Effect.delay(use(session), latency))
  return { cart, requests, withSession }
}

export type MadeUpShop = ReturnType<typeof madeUpShop>

const unusedTool = () => Effect.die(new Error("Outside clients don't go through the agent"))

/**
 * The tool surface of the given tools, with the real rule for a turn that has read outside text.
 * `repositories` is the Household behind them; without it the tools reach none.
 */
export const toolSurface = (
  definitions: readonly ToolDefinition[],
  repositories: Repositories = unusedRepositories(memoryPantry(householdId, []).repository)
) => {
  let marked = false
  let changed = false
  const call = (name: string, input: unknown): Effect.Effect<ToolResult> => {
    const tool = definitions.find((candidate) => candidate.name === name)
    const failed = (error: string): ToolResult => ({
      isError: true,
      content: { error },
      untrusted: false,
      cards: []
    })
    if (tool === undefined) return Effect.succeed(failed("UnknownTool"))
    return tool
      .execute(input, {
        memberId: owner.memberId,
        householdId,
        locale: "uk",
        threadId: Option.none(),
        afterImport: "keepDraft",
        repositories,
        change: unrecorded,
        authorize: (scopes, risk) =>
          Effect.suspend(() =>
            Option.match(refusal({ _tag: "Agent", tainted: marked }, name, scopes, risk), {
              onNone: () => Effect.void,
              onSome: Effect.fail
            })
          ),
        recordCart: (_connection, diff) =>
          Effect.sync(() => {
            changed ||= diff.length > 0
          })
      })
      .pipe(
        Effect.map((output) => {
          marked ||= output.untrusted
          return {
            isError: false,
            content: output.untrusted ? { notice: untrustedMarker, data: output.data } : output.data,
            untrusted: output.untrusted,
            cards: output.cards
          }
        }),
        Effect.catch((error) => Effect.succeed(failed(error._tag)))
      )
  }
  return Layer.succeed(
    McpTools,
    McpTools.of({
      definitions,
      turn: (_member, use) =>
        use({
          call,
          markPhotos: () => Effect.void,
          markUntrusted: Effect.sync(() => {
            marked = true
          }),
          recorded: Effect.sync(() => (changed ? Option.some(AgentCheckpointId.make(uuid(9003))) : Option.none()))
        }),
      call: unusedTool
    })
  )
}

/** refood's Silpo tools as they are, over a made-up shop. */
export const madeUpSilpoSurface = (shop: MadeUpShop, repositories?: Repositories) =>
  Layer.unwrap(Effect.map(silpoToolsWith(shop.withSession), (tools) => toolSurface(tools, repositories)))
