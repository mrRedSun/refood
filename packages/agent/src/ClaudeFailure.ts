import { householdTimeZone, type Locale } from "@refood/domain"
import { Option } from "effect"

// Why Claude could not answer a turn, and what the Member is told before the other engine does.

export type ClaudeFailure =
  /** The allowance or rate limit is spent. `resetsAt` is in seconds since 1970. */
  | { readonly _tag: "Limit"; readonly resetsAt: Option.Option<number> }
  /** No key, or one that is refused, or a model or account that may not be used. */
  | { readonly _tag: "Setup" }
  /** As many Claude answers as this server runs at once are already running. */
  | { readonly _tag: "Busy" }
  /** Claude broke down, said nothing or could not be started. `detail` is for the log: a code. */
  | { readonly _tag: "Broken"; readonly detail: string }

const setupErrors: ReadonlySet<string> = new Set([
  "authentication_failed",
  "oauth_org_not_allowed",
  "account_on_hold",
  "verification_required",
  "billing_error",
  "cloud_credential_error",
  "model_not_found"
])

/** The failure behind an error code of the SDK and an HTTP status. */
export const failureOf = (
  error: Option.Option<string>,
  status: Option.Option<number>,
  resetsAt: Option.Option<number>
): ClaudeFailure => {
  const code = Option.getOrElse(error, () => "")
  const http = Option.getOrElse(status, () => 0)
  if (code === "rate_limit" || http === 429) {
    return { _tag: "Limit", resetsAt }
  }
  if (setupErrors.has(code) || http === 401 || http === 403) {
    return { _tag: "Setup" }
  }
  return { _tag: "Broken", detail: code === "" ? `status ${String(http)}` : code }
}

const languageTag: Readonly<Record<Locale, string>> = { en: "en-GB", uk: "uk-UA" }

const clockTime = (locale: Locale, seconds: number): string =>
  new Intl.DateTimeFormat(languageTag[locale], {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: householdTimeZone
  }).format(new Date(seconds * 1000))

const words: Readonly<
  Record<
    Locale,
    {
      readonly limit: string
      readonly limitUntil: (time: string) => string
      readonly unavailable: string
      readonly busy: string
    }
  >
> = {
  en: {
    limit: "Claude’s usage limit is used up, so the usual model is answering.",
    limitUntil: (time) => `Claude’s usage limit is used up until ${time}, so the usual model is answering.`,
    unavailable: "Claude can’t be used right now, so the usual model is answering.",
    busy: "Claude is busy with other chats, so the usual model is answering."
  },
  uk: {
    limit: "Ліміт Claude вичерпано, тож відповідає звичайна модель.",
    limitUntil: (time) => `Ліміт Claude вичерпано, він відновиться ${time}. Поки що відповідає звичайна модель.`,
    unavailable: "Claude зараз недоступний, тож відповідає звичайна модель.",
    busy: "Claude зайнятий іншими чатами, тож відповідає звичайна модель."
  }
}

export const fallbackNotice = (failure: ClaudeFailure, locale: Locale): string => {
  const said = words[locale]
  switch (failure._tag) {
    case "Limit":
      return Option.match(failure.resetsAt, {
        onNone: () => said.limit,
        onSome: (seconds) => said.limitUntil(clockTime(locale, seconds))
      })
    case "Busy":
      return said.busy
    case "Setup":
    case "Broken":
      return said.unavailable
  }
}
