import { assert, describe, it } from "@effect/vitest"
import { canonicalJson, sha256Hex } from "../src/Canonical.ts"

describe("canonicalJson (RFC 8785)", () => {
  it("sorts keys by UTF-16 code units and drops whitespace", () => {
    assert.strictEqual(
      canonicalJson({ b: [1, { d: true, c: null }], a: "x", "€": 1, "\r": 2 }),
      '{"\\r":2,"a":"x","b":[1,{"c":null,"d":true}],"€":1}'
    )
  })

  it("serializes numbers as ECMAScript does", () => {
    assert.strictEqual(canonicalJson([1e21, 0.1, -0, 1e-7, 100]), "[1e+21,0.1,0,1e-7,100]")
  })

  it("refuses values JSON cannot hold", () => {
    assert.isUndefined(canonicalJson({ a: Number.NaN }))
    assert.isUndefined(canonicalJson([undefined]))
  })

  it("hashes with SHA-256", () => {
    assert.strictEqual(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
  })
})
