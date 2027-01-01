import { type AuthorizationRequest, type Grant, McpAuthRepository, type RegisteredClient } from "@refood/db"
import { type McpScope, McpGrantId, type MemberId, type PersonalToken, PersonalTokenId } from "@refood/domain"
import { DnsResolver, GuardedFetch, HttpsTransport } from "@refood/importer"
import { DateTime, Effect, Layer, Option } from "effect"
import { randomUUID } from "node:crypto"

/** A document served on a host, which resolves to `address`: HTML, a picture's bytes, or else JSON. */
export type TestDocument = { readonly address: string } & (
  { readonly body: unknown } | { readonly html: string } | { readonly png: Uint8Array }
)

/** The real guarded fetcher over scripted DNS and HTTPS, keyed by document URL. */
export const fakeFetcher = (documents: ReadonlyMap<string, TestDocument>) =>
  GuardedFetch.layer.pipe(
    Layer.provide([
      Layer.succeed(DnsResolver, {
        resolve: (host) =>
          Effect.succeed(
            [...documents]
              .filter(([url]) => new URL(url).host === host)
              .map(([, document]) => ({ address: document.address, family: 4 as const }))
          )
      }),
      Layer.succeed(HttpsTransport, {
        send: ({ url }) => {
          const document = documents.get(url.href)
          const [contentType, bytes] =
            document === undefined || "body" in document
              ? ["application/json", new TextEncoder().encode(JSON.stringify(document?.body))]
              : "html" in document
                ? ["text/html; charset=utf-8", new TextEncoder().encode(document.html)]
                : ["image/png", document.png]
          return Effect.succeed({
            status: document === undefined ? 404 : 200,
            header: (name: string) => (name === "content-type" ? contentType : undefined),
            readBody: () => Effect.succeed(bytes)
          })
        }
      })
    ])
  )

interface StoredGrant extends Omit<Grant, "revoked"> {
  revoked: boolean
  readonly clientName: string
  readonly createdAt: DateTime.Utc
}

interface Secret {
  readonly grantId: McpGrantId
  readonly expiresAt: DateTime.Utc
  readonly used: boolean
}

/** The MCP repository in memory, with the single-use and revocation rules of the Postgres one. */
export const fakeMcpRepository = () => {
  const clients = new Map<string, RegisteredClient>()
  const requests = new Map<string, AuthorizationRequest>()
  const grants = new Map<McpGrantId, StoredGrant>()
  const codes = new Map<string, Secret & { readonly redirectUri: string; readonly codeChallenge: string }>()
  const refresh = new Map<string, Secret>()
  const access = new Map<string, Secret>()
  const personal = new Map<string, { readonly memberId: MemberId; readonly token: PersonalToken; revoked: boolean }>()

  const live = <A extends { readonly expiresAt: DateTime.Utc }>(value: A | undefined) =>
    Effect.map(DateTime.now, (now) =>
      Option.filter(Option.fromNullishOr(value), (found) => DateTime.isLessThan(now, found.expiresAt))
    )

  const redeem = <A extends Secret>(secrets: Map<string, A>, hash: string) =>
    Option.flatMap(Option.fromNullishOr(secrets.get(hash)), (found) =>
      Option.map(Option.fromNullishOr(grants.get(found.grantId)), (grant) => {
        secrets.set(hash, { ...found, used: true })
        return { ...found, grant: { ...grant }, reused: found.used }
      })
    )

  const revoke = (id: McpGrantId) => {
    const grant = grants.get(id)
    if (grant !== undefined) {
      grant.revoked = true
    }
  }

  return Layer.succeed(
    McpAuthRepository,
    McpAuthRepository.of({
      registerClient: (client) => Effect.sync(() => void clients.set(client.clientId, client)),
      findClient: (id) => Effect.sync(() => Option.fromNullishOr(clients.get(id))),
      saveRequest: (hash, request) => Effect.sync(() => void requests.set(hash, request)),
      findRequest: (hash) => Effect.suspend(() => live(requests.get(hash))),
      takeRequest: (hash) =>
        Effect.suspend(() => {
          const request = requests.get(hash)
          requests.delete(hash)
          return live(request)
        }),
      createGrant: ({ memberId, request, scopes, codeHash, codeExpiresAt }) =>
        Effect.map(DateTime.now, (createdAt) => {
          const id = McpGrantId.make(randomUUID())
          const { clientId, clientName, resource, redirectUri, codeChallenge } = request
          grants.set(id, { id, memberId, clientId, clientName, resource, scopes, createdAt, revoked: false })
          codes.set(codeHash, { grantId: id, expiresAt: codeExpiresAt, used: false, redirectUri, codeChallenge })
        }),
      redeemCode: (hash) => Effect.sync(() => redeem(codes, hash)),
      redeemRefreshToken: (hash) => Effect.sync(() => redeem(refresh, hash)),
      issueTokens: (grantId, pair) =>
        Effect.sync(() => {
          access.set(pair.accessHash, { grantId, expiresAt: pair.accessExpiresAt, used: false })
          refresh.set(pair.refreshHash, { grantId, expiresAt: pair.refreshExpiresAt, used: false })
        }),
      revokeGrant: (id) =>
        Effect.sync(() => {
          revoke(id)
        }),
      findAccessToken: (hash) =>
        Effect.map(
          Effect.suspend(() => live(access.get(hash))),
          Option.flatMap((token) =>
            Option.filter(Option.fromNullishOr(grants.get(token.grantId)), (grant) => !grant.revoked)
          )
        ),
      listGrants: (memberId) =>
        Effect.sync(() =>
          [...grants.values()]
            .filter((grant) => grant.memberId === memberId && !grant.revoked)
            .map((grant) => ({ ...grant, clientHost: "", scopes: [...grant.scopes] }))
        ),
      revokeMemberGrant: (memberId, id) =>
        Effect.sync(() => {
          const owned = grants.get(id)?.memberId === memberId
          if (owned) {
            revoke(id)
          }
          return owned
        }),
      createPersonalToken: ({ memberId, tokenHash, name, scopes, expiresAt }) =>
        Effect.map(DateTime.now, (createdAt) => {
          const token = { id: PersonalTokenId.make(randomUUID()), name, scopes: [...scopes], createdAt, expiresAt }
          personal.set(tokenHash, { memberId, token, revoked: false })
          return token
        }),
      listPersonalTokens: (memberId) =>
        Effect.sync(() =>
          [...personal.values()].filter((row) => row.memberId === memberId && !row.revoked).map((row) => row.token)
        ),
      revokePersonalToken: (memberId, id) =>
        Effect.sync(() => {
          const row = [...personal.values()].find((value) => value.token.id === id && value.memberId === memberId)
          if (row !== undefined) {
            row.revoked = true
          }
          return row !== undefined
        }),
      findPersonalToken: (hash) =>
        Effect.map(DateTime.now, (now) =>
          Option.fromNullishOr(personal.get(hash)).pipe(
            Option.filter((row) => !row.revoked && DateTime.isLessThan(now, row.token.expiresAt)),
            Option.map((row): { memberId: MemberId; scopes: readonly McpScope[] } => ({
              memberId: row.memberId,
              scopes: row.token.scopes
            }))
          )
        )
    })
  )
}
