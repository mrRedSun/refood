// An opt-in look at what the real chef makes of photos, run by hand and never by `pnpm check` or
// CI. It fetches freely licensed photos from Wikimedia Commons, stores each as the app stores a
// chat photo, sends it without words to the chef over an invented Household in memory, and prints
// what the chef answered, which tools it asked for, and what its Pantry card proposed, missed and
// made up. It fails when a photo changed something, got no answer, or started ticked a food the
// photo does not hold: the rest is for a person to judge. No photo is kept in the repository. It reads the model from the same `MODEL_*` variables as the app (`.env.example`), never
// prints the key, spends a little of the allowance and takes a few minutes.
//
//   read -rs MODEL_API_KEY && export MODEL_API_KEY && pnpm photos:eval
//
// EVAL_LOCALE (default uk) is the app's language, EVAL_MESSAGE the words sent with each photo (none
// by default), and EVAL_ONLY keeps the photos whose kind holds it.
import { NodeFileSystem } from "@effect/platform-node"
import { type AgentEvent, ChatPhotoId, ChatThreadId, Locale, type SeenFood } from "@refood/domain"
import { MediaSettings, MediaStore } from "@refood/mcp-server"
import { Array as Arr, Clock, Config, Duration, Effect, FileSystem, Layer, Logger, Option, Path, Stream } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient, HttpClient } from "effect/http"
import { randomUUID } from "node:crypto"
import { fakeTools, makeWorld } from "../../mcp-server/test/support/Fakes.ts"
import { AgentRuntime, ModelProviderLive, ModelProviderSettings } from "../src/index.ts"
import { owner, world } from "./fakes.ts"
import { type PhotoTruth, scorePhoto } from "./support/photoEvaluation.ts"

const nothing: PhotoTruth = { clear: [], also: [] }

/** Each file's page on Commons names its author and licence. */
const photos = [
  {
    kind: "fridge",
    file: "Fruits and Vegetables in Refrigerator - 50838357566.jpg",
    license: "CC0",
    truth: {
      clear: [
        ["milk", "молок"],
        ["juice", "сік", "соку"],
        ["carrot", "морк"],
        ["spinach", "шпинат"],
        ["tomato", "помідор", "томат"],
        ["egg", "яйц", "яєць"],
        ["eggplant", "aubergine", "баклажан"],
        ["zucchini", "courgette", "cucumber", "кабач", "цукіні", "огір", "огірк"],
        ["lemon", "лимон"],
        ["grapefruit", "orange", "грейпфрут", "апельсин"],
        ["lime", "лайм"]
      ],
      also: [
        ["cheese", "mozzarella", "сир", "моцарел"],
        ["kiwi", "ківі"],
        ["butter", "вершк", "масл"]
      ]
    }
  },
  {
    kind: "freezer",
    file: "Freezer door open on refrigerator in home kitchen in New Orleans, March 2025.jpg",
    license: "CC BY-SA 2.0",
    truth: {
      clear: [
        ["bread", "loaf", "хліб", "батон", "булк"],
        ["pita", "flatbread", "naan", "pancake", "tortilla", "корж", "лаваш", "піт", "млинц", "оладк"]
      ],
      also: [
        ["ice", "лід", "льоду"],
        ["meatball", "фрикадел", "тефтел"],
        ["oat", "вівс"],
        ["orzo", "pasta", "орзо", "паст", "макарон"],
        ["beer", "drink", "пиво", "напій"],
        ["frozen", "заморож"],
        ["dumpling", "перогі", "вареник", "пельмен"]
      ]
    }
  },
  {
    kind: "shelf",
    file: "Built-in pantry.jpg",
    license: "CC BY-SA 3.0",
    truth: {
      clear: [
        ["sugar", "цукор", "цукр"],
        ["corn", "кукурудз"],
        ["pineapple", "ананас"],
        ["jello", "jell-o", "gelatin", "желе", "желатин"],
        ["pasta", "macaroni", "noodle", "lasagna", "макарон", "паст", "лазань", "вермішел"],
        ["oil", "олія", "олії"],
        ["bread", "хліб", "булк"]
      ],
      also: [
        ["canned", "консерв"],
        ["tomato", "томат", "помідор"],
        ["mandarin", "orange", "peach", "fruit", "мандарин", "апельсин", "персик", "фрукт"],
        ["beet", "bean", "soup", "vegetable", "буряк", "квасол", "біб", "боби", "суп", "овоч"],
        ["tuna", "fish", "тун", "риб"],
        ["ketchup", "sauce", "mayo", "salsa", "taco", "кетчуп", "соус", "майонез", "тако"],
        ["honey", "syrup", "jam", "peanut", "мед", "сироп", "джем", "варенн", "арахіс"],
        ["salt", "spice", "seasoning", "extract", "vanilla", "сіль", "солі", "спец", "припр", "екстракт", "ваніл"],
        ["vinegar", "water", "wine", "drink", "оцет", "оцт", "вода", "води", "вино", "напій"],
        ["nut", "горіх"],
        ["flour", "rice", "cornmeal", "grain", "cereal", "oat", "борошн", "рис", "круп", "пластів", "вівс"],
        ["coffee", "tea", "cocoa", "chocolate", "cake", "кав", "чай", "какао", "шоколад", "торт", "кекс", "суміш"],
        ["cracker", "chip", "snack", "popcorn", "cookie", "крекер", "чипс", "снек", "попкорн", "печив"],
        ["milk", "butter", "молок", "масл"],
        ["coloring", "gel", "dessert", "барвник", "десерт"]
      ]
    }
  },
  {
    kind: "groceries",
    file: "2024 U.S. Department of Agriculture (USDA) Food and Nutrition Service’s (FNS) Special Supplemental Nutrition Program for Women, Infants, and Children (WIC) family in everyday environments - 78.jpg",
    license: "Public domain",
    truth: {
      clear: [
        ["broccoli", "броколі"],
        ["banana", "банан"],
        ["milk", "молок"],
        ["peanut", "арахіс"],
        ["can", "bean", "tomato", "soup", "sauce", "консерв", "квасол", "томат", "помідор", "суп", "соус"]
      ],
      also: [
        ["apple", "orange", "fruit", "яблу", "апельсин", "фрукт"],
        ["juice", "сік"]
      ]
    }
  },
  {
    kind: "receipt",
    file: "Alexander's Supermarket receipt, late twentieth century.tif",
    license: "CC0",
    truth: {
      clear: [
        ["juice", "сік", "соку"],
        ["cake", "торт", "кекс", "тістеч", "бісквіт"],
        ["cola", "soda", "кол", "газован", "напій"],
        ["roll", "bun", "булоч", "булк"],
        ["tuna", "sandwich", "тун", "сендвіч", "бутерброд"],
        ["bread", "хліб"],
        ["beef", "patt", "burger", "котлет", "ялович"],
        ["cracker", "крекер"]
      ],
      also: [
        ["ice cream", "hoodsie", "морозив"],
        ["m&m", "candy", "confect", "snack", "fruit", "cartwheel", "цукерк", "драже", "снек", "солодощ", "мармелад"],
        ["sugar", "цук"],
        ["bakery", "випічк", "банан"],
        ["lemon", "cherry", "лимон", "вишн"]
      ]
    }
  },
  { kind: "dish", file: "2023-01-02 Borscht.jpg", license: "CC BY-SA 4.0", truth: nothing },
  {
    kind: "written recipe",
    file: "Pound cake recipe card - Handwritten 2024-05-21 103943 page 1.jpg",
    license: "CC BY-SA 4.0",
    truth: nothing
  },
  { kind: "no food", file: "Am Weißbrunnsee.JPG", license: "CC0", truth: nothing }
] as const satisfies readonly {
  readonly kind: string
  readonly file: string
  readonly license: string
  readonly truth: PhotoTruth
}[]

const Model = ModelProviderLive.pipe(Layer.provide(Layer.mergeAll(FetchHttpClient.layer, SecureRandom.layerWebCrypto)))

const Media = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* fs.makeTempDirectoryScoped()
    const settings = Layer.succeed(MediaSettings, { root, maxImageBytes: 10_000_000 })
    return MediaStore.layer.pipe(Layer.provide([settings, Path.layer]))
  })
).pipe(Layer.provide(NodeFileSystem.layer))

/** The photo as the chef would get it from the app. */
const fetched = (file: string) =>
  Effect.gen(function* () {
    const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
    const store = yield* MediaStore
    const response = yield* http.get(
      `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=1280`,
      { headers: { "user-agent": "refood-eval/1.0" } }
    )
    const id = ChatPhotoId.make(randomUUID())
    yield* store.saveChatPhoto(id, new Uint8Array(yield* response.arrayBuffer))
    return { id, bytes: Option.getOrThrow(yield* store.readChatPhoto(id, "full")) }
  }).pipe(Effect.timeout(Duration.seconds(60)))

/** What an event adds to the chef's answer. */
const said = (event: AgentEvent): string => {
  if (event._tag === "TextDelta") {
    return event.text
  }
  return event._tag === "Failed" ? `[failed: ${event.reason}]` : ""
}

/** One line of the card as it would start: ticked only when the chef was sure. */
const line = ({ amount, name, place, sure }: SeenFood) =>
  `${sure ? "[x]" : "[ ]"} ${name}${Option.match(amount, {
    onNone: () => "",
    onSome: ({ quantity, unit }) => ` ${String(quantity)} ${unit}`
  })} (${place})`

/** The card's proposal, which a later call of the same turn adds to under the one card. */
const proposalIn = (events: readonly AgentEvent[]) =>
  Arr.last(
    events.flatMap((event) => (event._tag === "Card" && event.card._tag === "PantryPhoto" ? [event.card] : []))
  ).pipe(Option.map(({ proposal }) => proposal))

const listed = (label: string, foods: readonly string[]) =>
  `    ${label}: ${foods.length === 0 ? "nothing" : foods.join(", ")}`

/** The tool calls an event reports. */
const asked = (event: AgentEvent): readonly string[] => {
  if (event._tag === "ToolFinished") {
    return [`    ${event.tool}: ${event.outcome}`]
  }
  return event._tag === "Proposal" ? [`    button offered: ${event.action.tool}`] : []
}

const look = (photo: (typeof photos)[number], locale: Locale, message: string) =>
  Effect.gen(function* () {
    const { bytes, id } = yield* fetched(photo.file)
    const model = yield* Layer.build(Model)
    const { layer } = world({
      model: { layer: Layer.succeedContext(model), asked: [] },
      mcp: fakeTools(makeWorld()),
      photoBytes: bytes
    })
    const started = yield* Clock.currentTimeMillis
    const events = yield* Effect.flatMap(AgentRuntime, (runtime) =>
      Stream.runCollect(
        runtime.run({ viewer: owner, threadId: ChatThreadId.make(randomUUID()), message, photos: [id], locale })
      )
    ).pipe(Effect.provide(layer), Effect.timeout(Duration.seconds(120)))
    const seconds = ((yield* Clock.currentTimeMillis) - started) / 1000
    const answer = events.map(said).join("").trim()
    const changed = events.some((event) => event._tag === "Checkpoint")
    const score = scorePhoto(photo.truth, proposalIn(events))
    const tickedInvented = score.invented.some(({ sure }) => sure)
    console.log(
      [
        `== ${photo.kind} (${photo.license}, ${seconds.toFixed(1)} s): ${photo.file}`,
        ...events.flatMap(asked),
        listed("proposed", score.proposed.map(line)),
        listed("missed", score.missed),
        listed("invented", score.invented.map(line)),
        answer,
        ...(changed ? ["!! the photo changed something"] : []),
        ...(tickedInvented ? ["!! a food the photo may not hold starts ticked"] : [])
      ].join("\n")
    )
    return !changed && !tickedInvented && answer !== "" && events.every((event) => event._tag !== "Failed")
  }).pipe(
    Effect.scoped,
    // One photo that cannot be fetched or answered must not hide the others.
    Effect.catchCause(() =>
      Effect.sync(() => {
        console.log(`== ${photo.kind}: could not be fetched or answered in time`)
        return false
      })
    )
  )

const program = Effect.gen(function* () {
  const settings = yield* ModelProviderSettings
  const locale = yield* Config.schema(Locale, "EVAL_LOCALE").pipe(Config.withDefault("uk" as const))
  const message = yield* Config.String("EVAL_MESSAGE").pipe(Config.withDefault(""))
  const only = yield* Config.String("EVAL_ONLY").pipe(Config.withDefault(""))
  console.log(`Model ${settings.primary.model}, app language ${locale}`)
  const fine = yield* Effect.forEach(
    photos.filter((photo) => photo.kind.includes(only)),
    (photo) => look(photo, locale, message)
  )
  return fine.every(Boolean) ? 0 : 1
}).pipe(
  // The chef's own log lines would bury the results.
  Effect.provide(Logger.layer([])),
  Effect.provide(Layer.mergeAll(ModelProviderSettings.layer, FetchHttpClient.layer, Media)),
  // A settings error may repeat a value, so it is not printed.
  Effect.catchTag("ConfigError", () =>
    Effect.sync(() => {
      console.error("Check the MODEL_* and EVAL_* variables: MODEL_API_KEY is required.")
      return 2
    })
  )
)

process.exitCode = await Effect.runPromise(program)
