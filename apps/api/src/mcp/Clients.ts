import { McpAuthRepository, type RegisteredClient } from "@refood/db"
import { GuardedFetch } from "@refood/importer"
import { Context, DateTime, Duration, Effect, Layer, Option, Schema } from "effect"
import { isAllowedRedirectUri, isMetadataClientId, isPlainText } from "./Rules.ts"

/** How long a fetched metadata document is trusted, and how many are kept. */
const cacheLifetime = Duration.minutes(10)
const cacheSize = 100

export const ClientName = Schema.Trim.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(100),
  Schema.makeFilter(isPlainText)
)
export const RedirectUris = Schema.NonEmptyArray(Schema.String.check(Schema.makeFilter(isAllowedRedirectUri))).check(
  Schema.isMaxLength(10)
)

const isUuid = Schema.is(Schema.String.check(Schema.isUUID()))

/** Only public clients: nothing here holds a client secret. */
const MetadataDocument = Schema.fromJsonString(
  Schema.Struct({
    client_id: Schema.String,
    client_name: ClientName,
    redirect_uris: RedirectUris,
    token_endpoint_auth_method: Schema.optionalKey(Schema.Literal("none"))
  })
)

/**
 * Finds a client by its `client_id`: an `https` URL is a Client ID Metadata Document, fetched
 * through the guarded fetcher (ADR 0005), anything else a dynamic registration.
 */
export class McpClients extends Context.Service<
  McpClients,
  { readonly find: (clientId: string) => Effect.Effect<Option.Option<RegisteredClient>> }
>()("@refood/api/McpClients") {
  static readonly layer = Layer.effect(
    McpClients,
    Effect.gen(function* () {
      const fetcher = yield* GuardedFetch
      const repository = yield* McpAuthRepository
      const cache = new Map<string, { readonly client: RegisteredClient; readonly until: DateTime.Utc }>()

      const fetchDocument = Effect.fn("McpClients.fetchDocument")(function* (clientId: string) {
        const fetched = yield* fetcher.get(clientId, {
          timeout: "5 seconds",
          maxBytes: 32_768,
          contentTypes: ["application/json"]
        })
        const document = yield* Schema.decodeUnknownEffect(MetadataDocument)(new TextDecoder().decode(fetched.body))
        // The document must name its own address, and a redirect would let another address speak for it.
        if (document.client_id !== clientId || fetched.url.href !== clientId) {
          return Option.none<RegisteredClient>()
        }
        return Option.some<RegisteredClient>({
          clientId,
          clientName: document.client_name,
          redirectUris: document.redirect_uris
        })
      })

      const fromDocument = Effect.fnUntraced(function* (clientId: string) {
        const now = yield* DateTime.now
        const cached = cache.get(clientId)
        if (cached !== undefined && DateTime.isLessThan(now, cached.until)) {
          return Option.some(cached.client)
        }
        const found = yield* fetchDocument(clientId).pipe(
          // Every fetch or parse failure means the same to the caller: this is no client.
          Effect.catch((error) =>
            Effect.logWarning("Client metadata document refused").pipe(
              Effect.annotateLogs({ error: error._tag }),
              Effect.as(Option.none<RegisteredClient>())
            )
          )
        )
        if (Option.isSome(found)) {
          const oldest = cache.size >= cacheSize ? cache.keys().next().value : undefined
          if (oldest !== undefined) {
            cache.delete(oldest)
          }
          cache.set(clientId, { client: found.value, until: DateTime.addDuration(now, cacheLifetime) })
        }
        return found
      })

      const find = (clientId: string) => {
        if (isMetadataClientId(clientId)) {
          return fromDocument(clientId)
        }
        // A registered id is a UUID, so anything else never reaches the database.
        return isUuid(clientId) ? repository.findClient(clientId) : Effect.succeedNone
      }

      return McpClients.of({ find })
    })
  )
}
