import { type PantryAmount, PantryItem, type PantryPlace, type StapleLevel } from "@refood/domain"
import { Schema } from "effect"

const decode = Schema.decodeUnknownSync(Schema.toType(PantryItem))

/** An invented PantryItem: an amount, or a staple's level. */
export const pantryItem = (
  n: number,
  name: string,
  place: PantryPlace,
  stock: PantryAmount | StapleLevel,
  version = 1
): PantryItem =>
  decode({
    id: `${String(n).padStart(8, "0")}-1111-4222-8333-444444444444`,
    householdId: "99999999-1111-4222-8333-444444444444",
    name,
    place,
    stock:
      typeof stock === "string" ? { _tag: "Staple", level: stock } : { _tag: "Measured", amount: stock },
    version
  })
