import { Effect, Option } from "effect"

/** The value inside `option`, or a failure with `error`. */
export const required = <A, E>(option: Option.Option<A>, error: E): Effect.Effect<A, E> =>
  Option.match(option, { onNone: () => Effect.fail(error), onSome: (value) => Effect.succeed(value) })
