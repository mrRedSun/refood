import type {
  ConnectedClient,
  CreatedPersonalToken,
  McpAccessGroup,
  McpGrantId,
  NewPersonalToken,
  PersonalToken,
  PersonalTokenId,
  SignInRequired,
  TelegramAccount,
  TelegramGroup,
  TelegramUserId
} from "@refood/domain"
import { Effect } from "effect"
import type { HttpApiClient } from "effect/http-api"
import { callTimeout, transportFailures, type ApiUnavailable } from "./errors.ts"

type Common = SignInRequired | ApiUnavailable

/** What is connected to the Member's account: AI apps over MCP, personal tokens and Telegram. */
export interface ConnectionsApiShape {
  readonly mcpClients: Effect.Effect<readonly ConnectedClient[], Common>
  readonly revokeMcpClient: (id: McpGrantId) => Effect.Effect<void, Common>
  readonly personalTokens: Effect.Effect<readonly PersonalToken[], Common>
  /** The answer is the only time the token's secret is shown. */
  readonly createPersonalToken: (input: NewPersonalToken) => Effect.Effect<CreatedPersonalToken, Common>
  readonly revokePersonalToken: (id: PersonalTokenId) => Effect.Effect<void, Common>
  readonly telegramAccounts: Effect.Effect<readonly TelegramAccount[], Common>
  readonly unlinkTelegram: (userId: TelegramUserId) => Effect.Effect<void, Common>
}

/** Removing what is already gone, say from another device, is done rather than failed. */
const gone = () => Effect.void

/** `ConnectionsApiShape` over the derived `RefoodApi` client. */
export const connectionsApi = (
  client: HttpApiClient.Client<typeof McpAccessGroup | typeof TelegramGroup>
): ConnectionsApiShape => ({
  mcpClients: client.mcpAccess.listClients().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  revokeMcpClient: (id) =>
    client.mcpAccess
      .revokeClient({ params: { id } })
      .pipe(
        Effect.asVoid,
        Effect.timeout(callTimeout),
        Effect.catchTags({ ...transportFailures, McpAccessNotFound: gone })
      ),
  personalTokens: client.mcpAccess.listTokens().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  createPersonalToken: (input) =>
    client.mcpAccess
      .createToken({ payload: input })
      .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  revokePersonalToken: (id) =>
    client.mcpAccess
      .revokeToken({ params: { id } })
      .pipe(
        Effect.asVoid,
        Effect.timeout(callTimeout),
        Effect.catchTags({ ...transportFailures, McpAccessNotFound: gone })
      ),
  telegramAccounts: client.telegram.list().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  unlinkTelegram: (userId) =>
    client.telegram
      .unlink({ params: { userId } })
      .pipe(
        Effect.asVoid,
        Effect.timeout(callTimeout),
        Effect.catchTags({ ...transportFailures, TelegramLinkNotFound: gone })
      )
})
