import { createHash } from "node:crypto"

/**
 * JSON as RFC 8785 (JSON Canonicalization Scheme) writes it: object keys sorted by their UTF-16
 * code units, no whitespace, and numbers and strings as ECMAScript's `JSON.stringify` writes
 * them, which is what the scheme specifies. A change of key order or spacing in a document from
 * Silpo therefore changes nothing, while any change of content changes the result.
 */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value)
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("JSON has no representation for a number that is not finite")
    }
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`
  }
  if (typeof value === "object") {
    const entries = Object.entries(value).filter(([, field]) => field !== undefined)
    entries.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    return `{${entries.map(([key, field]) => `${JSON.stringify(key)}:${canonicalJson(field)}`).join(",")}}`
  }
  throw new TypeError(`JSON has no representation for a ${typeof value}`)
}

/** The SHA-256 of a value's canonical JSON, hex-encoded. */
export const canonicalHash = (value: unknown): string =>
  createHash("sha256").update(canonicalJson(value), "utf8").digest("hex")
