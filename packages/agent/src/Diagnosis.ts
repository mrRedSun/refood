import { Predicate } from "effect"

/** How deep a chain of causes is followed. */
const maxDepth = 6

/** A name made by a program: an error tag, an SQL state, a provider's error code. Prose never matches. */
const identifier = /^[\w./-]{1,64}$/u

/** Where a stack trace starts: a file, line and column, without the message above it. */
const stackFrame = /^\s+at (?:.*\()?(\S+:\d+:\d+)\)?$/mu

const field = (value: unknown, ...path: readonly string[]): unknown =>
  path.reduce<unknown>((at, key) => (Predicate.hasProperty(at, key) ? at[key] : undefined), value)

const named = (value: unknown): string | undefined =>
  typeof value === "number" || (typeof value === "string" && identifier.test(value)) ? String(value) : undefined

/** One error of the chain, by its name and the codes it carries. */
const describe = (error: unknown): string => {
  const facts = {
    reason: named(field(error, "reason")),
    kind: named(field(error, "kind")),
    code: named(field(error, "code")) ?? named(field(error, "metadata", "openai", "errorCode")),
    type: named(field(error, "metadata", "openai", "errorType")),
    status: named(field(error, "http", "response", "status"))
  }
  return [
    named(field(error, "_tag")) ?? named(field(error, "name")) ?? "unknown",
    ...Object.entries(facts).flatMap(([key, value]) => (value === undefined ? [] : [`${key}=${value}`]))
  ].join(" ")
}

const chainOf = (error: unknown): readonly unknown[] => {
  const chain = [error]
  for (let current = error; chain.length < maxDepth;) {
    const reason = field(current, "reason")
    current = Predicate.isObject(reason) ? reason : field(current, "cause")
    if (!Predicate.isObject(current) || chain.includes(current)) {
      break
    }
    chain.push(current)
  }
  return chain
}

/**
 * Why something failed, fit for the log: the tags, codes and HTTP status along the chain of causes,
 * and where the innermost error was thrown, such as
 * `AiError > RateLimitError code=rate_limit_exceeded status=429`. Messages, descriptions and bodies
 * are left out, because a provider or the database may repeat a prompt or a row in them.
 */
export const diagnose = (error: unknown): string => {
  const chain = chainOf(error)
  const stack = field(chain.at(-1), "stack")
  const at = typeof stack === "string" ? stackFrame.exec(stack)?.[1] : undefined
  return `${chain.map(describe).join(" > ")}${at === undefined ? "" : ` at ${at}`}`
}
