import { NewPersonalToken, type McpScope, type TelegramAccount } from "@refood/domain"
import { Option, Schema } from "effect"

/** What a new token may do until the Member says otherwise: read, as the consent screen starts. */
export const defaultScopes: readonly McpScope[] = ["recipes:read", "plan:read", "household:read"]

export const lifetimes = ["30", "90", "365"] as const
export type Lifetime = (typeof lifetimes)[number]

export interface TokenForm {
  readonly name: string
  readonly scopes: readonly McpScope[]
  readonly lifetime: Lifetime
}

export const emptyTokenForm: TokenForm = { name: "", scopes: defaultScopes, lifetime: "90" }

export const withScope = (form: TokenForm, scope: McpScope, allowed: boolean): TokenForm => ({
  ...form,
  scopes: allowed ? [...form.scopes, scope] : form.scopes.filter((other) => other !== scope)
})

const decodeToken = Schema.decodeUnknownOption(NewPersonalToken)

/** The token the form asks for, or none while it has no name or allows nothing. */
export const newToken = (form: TokenForm): Option.Option<NewPersonalToken> =>
  decodeToken({ name: form.name, scopes: form.scopes, expiresInDays: Number(form.lifetime) })

/** How a Member knows one of their Telegram accounts. */
export const telegramName = (account: TelegramAccount): string =>
  Option.match(account.username, { onNone: () => account.displayName, onSome: (username) => `@${username}` })

/** The bot's chat, opened with the start parameter the bot itself puts in its links. */
export const telegramBotAddress = "https://t.me/refood_app?start=link"
