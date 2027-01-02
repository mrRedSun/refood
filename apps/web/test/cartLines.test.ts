import { type ProductOffer, type ProposedLine, SilpoProductId } from "@refood/domain"
import { Option } from "effect"
import { describe, expect, it } from "vitest"
import {
  amountText,
  cartQuantityText,
  groupedLines,
  stockWarning,
  totalText
} from "../src/features/chat/cards/cartLines.ts"
import { en } from "../src/i18n/en.ts"
import { uk } from "../src/i18n/uk.ts"

const english = { t: en, locale: "en" } as const
const ukrainian = { t: uk, locale: "uk" } as const

const piece: ProductOffer = { weighted: false, price: 45, inStock: true }
const weighed: ProductOffer = { weighted: true, price: 320, inStock: true, stock: 0.3 }

const line = (id: string, effect: ProposedLine["effect"], offer: Option.Option<ProductOffer>): ProposedLine => ({
  productId: SilpoProductId.make(id),
  title: id,
  effect,
  offer
})

describe("the words of a proposed cart line", () => {
  it("writes a cart's kilograms to the gram, and a count bare", () => {
    expect(cartQuantityText(1.5, true, english)).toBe("1.5 kg")
    expect(cartQuantityText(0.125, true, ukrainian)).toBe("0,125 кг")
    expect(cartQuantityText(2, false, english)).toBe("2")
  })

  it("tells pieces from kilograms, to the gram", () => {
    const added = { _tag: "Added", to: 0.125 } as const

    expect(amountText(line("fish", added, Option.some(weighed)), english)).toBe("0.125 kg")
    expect(amountText(line("fish", added, Option.some(weighed)), ukrainian)).toBe("0,125 кг")
    expect(amountText(line("tea", { _tag: "Changed", from: 1, to: 3 }, Option.some(piece)), english)).toBe(
      "1 pcs → 3 pcs"
    )
    // Without an offer the unit is not known, so none is made up.
    expect(amountText(line("salt", { _tag: "Set", to: 2 }, Option.none()), english)).toBe("2")
  })

  it("warns when Silpo has less than is asked for", () => {
    const asked = line("fish", { _tag: "Added", to: 0.5 }, Option.some(weighed))

    expect(Option.getOrNull(stockWarning(asked, english))).toBe("Only 0.3 kg in stock")
  })

  it("puts removals first and says when the estimate is short of a price", () => {
    const lines = [
      line("tea", { _tag: "Added", to: 2 }, Option.some(piece)),
      line("salt", { _tag: "Set", to: 1 }, Option.none()),
      line("milk", { _tag: "Removed", from: Option.some(1), to: 0 }, Option.some(piece))
    ]

    expect(groupedLines(lines).map(({ kind }) => kind)).toEqual(["Removed", "Added", "Set"])
    expect(Option.getOrThrow(totalText(lines, english))).toEqual({
      sum: Option.some("≈ UAH\u00a090.00"),
      short: Option.some("Not counted, no price: 1")
    })
    expect(Option.isNone(totalText(lines.slice(2), english))).toBe(true)
  })
})
