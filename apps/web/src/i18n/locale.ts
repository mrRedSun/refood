import type { Locale } from "@refood/domain"
import { Option } from "effect"

/**
 * The locale to use before a Member is known: Ukrainian when the browser's first language is, English
 * otherwise. This is the rule apps/api applies to `Accept-Language` on the pages it renders.
 */
export const browserLocale = (languages: readonly string[]): Locale =>
  (languages[0] ?? "").trim().toLowerCase().startsWith("uk") ? "uk" : "en"

export interface LocaleSources {
  /** What the Member picked in Profile on this device, if anything. */
  readonly chosen: Option.Option<Locale>
  /** The Member's own setting, once they are signed in. */
  readonly member: Option.Option<Locale>
  readonly browser: Locale
}

/** A choice made on this device wins, then the Member's setting, then the browser's language. */
export const resolveLocale = ({ chosen, member, browser }: LocaleSources): Locale =>
  Option.getOrElse(
    Option.orElse(chosen, () => member),
    () => browser
  )
