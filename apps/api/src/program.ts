import { Locale } from "@refood/domain"
import { Effect, Schema } from "effect"

/**
 * The api's top-level program. It only announces itself until its ticket composes real layers.
 * It reads one workspace package, so the container smoke test proves that @refood/* imports resolve in the image.
 */
export const program = Schema.decodeUnknownEffect(Locale)("en").pipe(
  Effect.tap((locale) => Effect.logInfo(`refood api scaffold started (default locale: ${locale})`)),
  Effect.as("started")
)
