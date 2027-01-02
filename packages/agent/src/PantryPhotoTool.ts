import {
  FoodName,
  mergeSeenFoods,
  PantryAmount,
  type PantryPhotoProposal,
  PantryPlace,
  PhotoShows,
  type SeenFood,
  toKitchenAmount
} from "@refood/domain"
import { jsonSchemaOf } from "@refood/mcp-server"
import { Option, Result, Schema } from "effect"
import { modelTool } from "./ModelStep.ts"

// The chat-only tool that proposes what a photo of food would change in the Pantry. It writes nothing:
// refood shows the proposal as a card, compares it with the Pantry itself, and writes only what the
// Member ticks and applies.

export const proposePantryToolName = "propose_pantry_update"

const PhotoUnit = Schema.Literals(["g", "kg", "ml", "l", "piece"])

// Every key is required, and `null` stands for what was not seen.
const foodFields = {
  name: Schema.String.annotate({
    description:
      "the food in a few words, in the language the Member writes in. A food the Pantry already lists keeps the Pantry's own name"
  }),
  quantity: Schema.NullOr(Schema.Finite).annotate({
    description:
      "only an amount the photo shows: pieces you can count, or a weight or volume you can read on a label or receipt. Otherwise null; never estimate it"
  }),
  unit: Schema.NullOr(PhotoUnit).annotate({ description: "the quantity's unit; null without one" }),
  place: PantryPlace.annotate({ description: "where it is kept: pantry is the cupboard, spices the spice shelf" }),
  sure: Schema.Boolean.annotate({ description: "false when you are guessing what it is or how much there is" })
}

const ProposedFoods = Schema.Struct({
  shows: PhotoShows.annotate({
    description: "home for food where it is kept, groceries for food just bought, receipt for a receipt"
  }),
  places: Schema.Array(PantryPlace).annotate({
    description: "for home, each place the photos show; empty for groceries and a receipt"
  }),
  foods: Schema.Array(Schema.Struct(foodFields)).annotate({
    description: "every food in all the photos of this message, each once"
  })
})

export const proposePantryTool = modelTool({
  name: proposePantryToolName,
  chatDescription:
    "For photos of food at home, groceries or a receipt: shows the Member one card of what would change in their Pantry, and writes nothing. Call it once with all the foods. Leave out use-by dates and prices.",
  inputSchema: jsonSchemaOf(ProposedFoods)
})

/** What is read: a food whose name or place cannot be read is left out rather than failing the rest. */
const Draft = Schema.Struct({
  shows: PhotoShows,
  places: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  foods: Schema.Array(Schema.Unknown)
})
const DraftFood = Schema.Struct({
  name: FoodName,
  quantity: Schema.optionalKey(Schema.Unknown),
  unit: Schema.optionalKey(Schema.Unknown),
  place: PantryPlace,
  sure: Schema.optionalKey(Schema.Unknown)
})

const decodeDraft = Schema.decodeUnknownOption(Draft)
const decodeFood = Schema.decodeUnknownOption(DraftFood)
const decodePlace = Schema.decodeUnknownOption(PantryPlace)
const decodeUnit = Schema.decodeUnknownOption(PhotoUnit)
const decodeQuantity = Schema.decodeUnknownOption(Schema.Finite)
const decodeAmount = Schema.decodeUnknownOption(PantryAmount)

/** The amount in the Pantry's units, or none when what was given is no amount. */
const amountOf = (name: string, quantity: unknown, unit: unknown): Option.Option<PantryAmount> =>
  Option.flatMap(Option.all([decodeQuantity(quantity), decodeUnit(unit)]), ([count, measure]) =>
    count > 0
      ? Option.flatMap(
          Option.flatMap(
            decodeAmount({
              quantity: measure === "kg" || measure === "l" ? count * 1000 : count,
              unit: measure === "kg" ? "g" : measure === "l" ? "ml" : measure
            }),
            (amount) => toKitchenAmount(amount, name)
          ),
          decodeAmount
        )
      : Option.none()
  )

const foodOf = (input: unknown): readonly SeenFood[] =>
  Option.toArray(
    Option.map(decodeFood(input), ({ name, quantity, unit, place, sure }): SeenFood => ({
      name,
      amount: amountOf(name, quantity, unit),
      place,
      // Only a plain yes starts ticked.
      sure: sure === true
    }))
  )

/** The model's arguments as the proposal a card keeps; none when they hold no food that can be read. */
export const readPantryProposal = (input: unknown): Result.Result<PantryPhotoProposal, "unreadable" | "noFood"> =>
  Option.match(decodeDraft(input), {
    onNone: () => Result.fail("unreadable" as const),
    onSome: ({ shows, places = [], foods }) => {
      const read = mergeSeenFoods(foods.flatMap(foodOf))
      if (read.length === 0) return Result.fail("noFood" as const)
      const shown = new Set(places.flatMap((place) => Option.toArray(decodePlace(place))))
      return Result.succeed({
        shows,
        // Groceries and a receipt show no place, so nothing at home counts as missing from them.
        places: shows === "home" ? PantryPlace.literals.filter((place) => shown.has(place)) : [],
        foods: read
      })
    }
  })

export const proposalShown =
  "Shown to the Member as a card that compares these with the Pantry. Nothing has changed: they correct it and apply it with a tap. In one short sentence, say what you could not make out, and ask for another photo only where that would help. Don't list the foods again, and don't call update_pantry for them."

export const proposalRefusals: Readonly<Record<"unreadable" | "noFood" | "noPhoto", string>> = {
  unreadable: "Not shown: the arguments could not be read. Call again with every key, and null for what was not seen.",
  noFood: "Not shown: no food was named. Say what you cannot make out in the photos.",
  noPhoto: "Not shown: there is no photo to read here. For what the Member says in words, call update_pantry."
}
