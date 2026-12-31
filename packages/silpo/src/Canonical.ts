import { createHash } from "node:crypto"

/**
 * JSON canonicalization (RFC 8785, JCS) for values parsed from JSON: object keys sorted by UTF-16
 * code units, no whitespace, strings and numbers serialized as ECMAScript's `JSON.stringify` does,
 * which is what JCS specifies for both. Returns `undefined` for a value JSON cannot hold.
 */
export const canonicalJson = (value: unknown): string | undefined => {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value)
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? JSON.stringify(value) : undefined
  }
  if (Array.isArray(value)) {
    const items: string[] = []
    for (const item of value) {
      const encoded = canonicalJson(item)
      if (encoded === undefined) return undefined
      items.push(encoded)
    }
    return `[${items.join(",")}]`
  }
  if (typeof value === "object") {
    const members: string[] = []
    // Default sort compares UTF-16 code units, as JCS requires.
    for (const key of Object.keys(value).sort()) {
      const encoded = canonicalJson(Reflect.get(value, key))
      if (encoded === undefined) return undefined
      members.push(`${JSON.stringify(key)}:${encoded}`)
    }
    return `{${members.join(",")}}`
  }
  return undefined
}

/** Lower-case hex SHA-256 of a string's UTF-8 bytes. */
export const sha256Hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex")
