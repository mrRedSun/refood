import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { canonicalHash, canonicalJson } from "../src/index.ts"

describe("canonicalJson", () => {
  it("sorts keys, drops whitespace and keeps array order", () => {
    assert.strictEqual(
      canonicalJson({ b: [3, 1, { d: true, c: null }], a: "x" }),
      '{"a":"x","b":[3,1,{"c":null,"d":true}]}'
    )
  })

  it("orders keys by UTF-16 code units and writes numbers as ECMAScript does (RFC 8785)", () => {
    // From RFC 8785 section 3.2.3: "\r" < "1" < "\u0080" < "\u00f6" < "\u20ac" < "\ud83d\ude00" < "\ufb33".
    const sorted = canonicalJson({
      "\u20ac": 1,
      "\r": 2,
      "\ufb33": 3,
      "1": 4,
      "\ud83d\ude00": 5,
      "\u0080": 6,
      "\u00f6": 7
    })
    assert.strictEqual(sorted, '{"\\r":2,"1":4,"\u0080":6,"\u00f6":7,"\u20ac":1,"\ud83d\ude00":5,"\ufb33":3}')
    assert.strictEqual(canonicalJson([1e21, 0.000001, -0, 1.5e-7]), "[1e+21,0.000001,0,1.5e-7]")
  })

  it("refuses what JSON cannot hold", () => {
    assert.throws(() => canonicalJson(Number.NaN))
    assert.throws(() => canonicalJson({ f: () => 1 }))
  })

  it.prop(
    "gives the same hash whatever the key order",
    [Schema.Record(Schema.String, Schema.Union([Schema.Finite, Schema.String, Schema.Boolean]))],
    ([record]) => canonicalHash(record) === canonicalHash(Object.fromEntries(Object.entries(record).reverse()))
  )
})
