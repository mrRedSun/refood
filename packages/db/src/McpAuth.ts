import { ConnectedClient, McpGrantId, McpScope, MemberId, type PersonalToken, PersonalTokenId } from "@refood/domain"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"

export interface RegisteredClient {
  readonly clientId: string
  readonly clientName: string
  readonly redirectUris: readonly string[]
}

/** A validated authorization request waiting for the Member's consent. */
export interface AuthorizationRequest {
  readonly clientId: string
  readonly clientName: string
  readonly redirectUri: string
  readonly state: Option.Option<string>
  readonly codeChallenge: string
  readonly scopes: readonly McpScope[]
  readonly resource: string
  readonly expiresAt: DateTime.Utc
}

/** What a token or code was issued for. */
export interface Grant {
  readonly id: McpGrantId
  readonly memberId: MemberId
  readonly clientId: string
  readonly scopes: readonly McpScope[]
  readonly resource: string
  readonly revoked: boolean
}

/** A single-use secret as it was when presented: `reused` says it had been presented before. */
export interface Redeemed {
  readonly grant: Grant
  readonly expiresAt: DateTime.Utc
  readonly reused: boolean
}

export interface RedeemedCode extends Redeemed {
  readonly redirectUri: string
  readonly codeChallenge: string
}

export interface TokenPair {
  readonly accessHash: string
  readonly accessExpiresAt: DateTime.Utc
  readonly refreshHash: string
  readonly refreshExpiresAt: DateTime.Utc
}

export interface AccessRecord {
  readonly memberId: MemberId
  readonly clientId: string
  readonly scopes: readonly McpScope[]
  readonly resource: string
}

/**
 * The state of the MCP authorization server. Secrets arrive already hashed. A code or refresh token
 * is marked used in the same statement that reads it, so two presentations cannot both be first.
 */
export class McpAuthRepository extends Context.Service<
  McpAuthRepository,
  {
    /** Stores a dynamically registered client, which expires unless it is used to authorize. */
    readonly registerClient: (client: RegisteredClient, expiresAt: DateTime.Utc) => Effect.Effect<void>
    readonly findClient: (clientId: string) => Effect.Effect<Option.Option<RegisteredClient>>
    readonly saveRequest: (requestHash: string, request: AuthorizationRequest) => Effect.Effect<void>
    readonly findRequest: (requestHash: string) => Effect.Effect<Option.Option<AuthorizationRequest>>
    /** Removes and returns the request, so consent is answered once. */
    readonly takeRequest: (requestHash: string) => Effect.Effect<Option.Option<AuthorizationRequest>>
    /** Records the Member's consent and its first code, and keeps a registered client from expiring. */
    readonly createGrant: (input: {
      readonly memberId: MemberId
      readonly request: AuthorizationRequest
      readonly scopes: readonly McpScope[]
      readonly codeHash: string
      readonly codeExpiresAt: DateTime.Utc
    }) => Effect.Effect<void>
    readonly redeemCode: (codeHash: string) => Effect.Effect<Option.Option<RedeemedCode>>
    readonly redeemRefreshToken: (tokenHash: string) => Effect.Effect<Option.Option<Redeemed>>
    readonly issueTokens: (grantId: McpGrantId, tokens: TokenPair) => Effect.Effect<void>
    readonly revokeGrant: (grantId: McpGrantId) => Effect.Effect<void>
    /** The access token's grant, while the token is unexpired and the grant is not revoked. */
    readonly findAccessToken: (tokenHash: string) => Effect.Effect<Option.Option<AccessRecord>>
    /** The Member's grants that are not revoked, newest first. */
    readonly listGrants: (memberId: MemberId) => Effect.Effect<readonly ConnectedClient[]>
    /** Whether the Member had a grant with this id; it is revoked. */
    readonly revokeMemberGrant: (memberId: MemberId, grantId: McpGrantId) => Effect.Effect<boolean>
    readonly createPersonalToken: (input: {
      readonly memberId: MemberId
      readonly tokenHash: string
      readonly name: string
      readonly scopes: readonly McpScope[]
      readonly expiresAt: DateTime.Utc
    }) => Effect.Effect<PersonalToken>
    readonly listPersonalTokens: (memberId: MemberId) => Effect.Effect<readonly PersonalToken[]>
    readonly revokePersonalToken: (memberId: MemberId, id: PersonalTokenId) => Effect.Effect<boolean>
    readonly findPersonalToken: (
      tokenHash: string
    ) => Effect.Effect<Option.Option<{ readonly memberId: MemberId; readonly scopes: readonly McpScope[] }>>
  }
>()("@refood/db/McpAuthRepository") {}

const Scopes = Schema.String
const decodeScopes = Schema.decodeUnknownEffect(Schema.Array(McpScope))
const scopesOf = (text: string) => decodeScopes(text.split(" "))
const UriList = Schema.fromJsonString(Schema.Array(Schema.String))

const ClientRow = Schema.Struct({ client_id: Schema.String, client_name: Schema.String, redirect_uris: UriList })
const RequestRow = Schema.Struct({
  client_id: Schema.String,
  client_name: Schema.String,
  redirect_uri: Schema.String,
  state: Schema.NullOr(Schema.String),
  code_challenge: Schema.String,
  scopes: Scopes,
  resource: Schema.String,
  expires_at: Schema.DateTimeUtcFromDate
})
const GrantColumns = {
  id: McpGrantId,
  member_id: MemberId,
  client_id: Schema.String,
  scopes: Scopes,
  resource: Schema.String,
  revoked: Schema.Boolean,
  expires_at: Schema.DateTimeUtcFromDate,
  reused: Schema.Boolean
}
const CodeRow = Schema.Struct({ ...GrantColumns, redirect_uri: Schema.String, code_challenge: Schema.String })
const RefreshRow = Schema.Struct(GrantColumns)
const AccessRow = Schema.Struct({
  member_id: MemberId,
  client_id: Schema.String,
  scopes: Scopes,
  resource: Schema.String
})
const ListedRow = Schema.Struct({
  id: McpGrantId,
  client_id: Schema.String,
  client_name: Schema.String,
  scopes: Scopes,
  created_at: Schema.DateTimeUtcFromDate
})
const PersonalRow = Schema.Struct({
  id: PersonalTokenId,
  name: Schema.String,
  scopes: Scopes,
  created_at: Schema.DateTimeUtcFromDate,
  expires_at: Schema.DateTimeUtcFromDate
})

const hostOf = (clientId: string): string => (URL.canParse(clientId) ? new URL(clientId).host : "")

const toPersonal = (row: typeof PersonalRow.Type) =>
  Effect.map(scopesOf(row.scopes), (scopes): PersonalToken => ({
    id: row.id,
    name: row.name,
    scopes,
    createdAt: row.created_at,
    expiresAt: row.expires_at
  }))

export const McpAuthRepositoryLive = Layer.effect(
  McpAuthRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    // A database failure or an unreadable row is nothing a caller can act on.
    const defects = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.orDie(effect)
    const now = Effect.map(DateTime.now, DateTime.toDateUtc)

    const rows = <S extends Schema.Top & { readonly DecodingServices: never }, E, R>(
      schema: S,
      query: Effect.Effect<unknown, E, R>
    ) => Effect.flatMap(query, Schema.decodeUnknownEffect(Schema.Array(schema)))

    const first = <A>(all: readonly A[]) => Option.fromNullishOr(all[0])

    const toRequest = (row: typeof RequestRow.Type) =>
      Effect.map(scopesOf(row.scopes), (scopes): AuthorizationRequest => ({
        clientId: row.client_id,
        clientName: row.client_name,
        redirectUri: row.redirect_uri,
        state: Option.fromNullOr(row.state),
        codeChallenge: row.code_challenge,
        scopes,
        resource: row.resource,
        expiresAt: row.expires_at
      }))

    const requestFrom = <E, R>(query: Effect.Effect<unknown, E, R>) =>
      Effect.gen(function* () {
        const at = yield* DateTime.now
        const found = first(yield* rows(RequestRow, query)).pipe(
          Option.filter((row) => DateTime.isLessThan(at, row.expires_at))
        )
        return yield* Effect.transposeOption(Option.map(found, toRequest))
      })

    const toGrant = (row: typeof RefreshRow.Type) =>
      Effect.map(scopesOf(row.scopes), (scopes): Grant => ({
        id: row.id,
        memberId: row.member_id,
        clientId: row.client_id,
        scopes,
        resource: row.resource,
        revoked: row.revoked
      }))

    return McpAuthRepository.of({
      registerClient: (client, expiresAt) =>
        Effect.gen(function* () {
          const at = yield* now
          yield* sql`DELETE FROM mcp_clients WHERE expires_at <= ${at}`
          yield* sql`
            INSERT INTO mcp_clients (client_id, client_name, redirect_uris, created_at, expires_at)
            VALUES (${client.clientId}, ${client.clientName}, ${JSON.stringify(client.redirectUris)}, ${at},
              ${DateTime.toDateUtc(expiresAt)})
          `
        }).pipe(defects),

      findClient: (clientId) =>
        Effect.gen(function* () {
          const found = first(
            yield* rows(
              ClientRow,
              sql`
                SELECT client_id, client_name, redirect_uris FROM mcp_clients
                WHERE client_id = ${clientId} AND (expires_at IS NULL OR expires_at > ${yield* now})
              `
            )
          )
          return Option.map(found, (row): RegisteredClient => ({
            clientId: row.client_id,
            clientName: row.client_name,
            redirectUris: row.redirect_uris
          }))
        }).pipe(defects),

      saveRequest: (requestHash, request) =>
        Effect.gen(function* () {
          yield* sql`DELETE FROM mcp_authorization_requests WHERE expires_at <= ${yield* now}`
          yield* sql`
            INSERT INTO mcp_authorization_requests
              (request_hash, client_id, client_name, redirect_uri, state, code_challenge, scopes, resource, expires_at)
            VALUES (${requestHash}, ${request.clientId}, ${request.clientName}, ${request.redirectUri},
              ${Option.getOrNull(request.state)}, ${request.codeChallenge}, ${request.scopes.join(" ")},
              ${request.resource}, ${DateTime.toDateUtc(request.expiresAt)})
          `
        }).pipe(defects),

      findRequest: (requestHash) =>
        requestFrom(sql`SELECT * FROM mcp_authorization_requests WHERE request_hash = ${requestHash}`).pipe(defects),

      takeRequest: (requestHash) =>
        requestFrom(sql`DELETE FROM mcp_authorization_requests WHERE request_hash = ${requestHash} RETURNING *`).pipe(
          defects
        ),

      createGrant: ({ memberId, request, scopes, codeHash, codeExpiresAt }) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const at = yield* now
              yield* sql`
                WITH grant_row AS (
                  INSERT INTO mcp_grants (member_id, client_id, client_name, scopes, resource, created_at)
                  VALUES (${memberId}, ${request.clientId}, ${request.clientName}, ${scopes.join(" ")},
                    ${request.resource}, ${at})
                  RETURNING id
                )
                INSERT INTO mcp_codes (code_hash, grant_id, redirect_uri, code_challenge, expires_at)
                SELECT ${codeHash}, id, ${request.redirectUri}, ${request.codeChallenge},
                  ${DateTime.toDateUtc(codeExpiresAt)}
                FROM grant_row
              `
              yield* sql`UPDATE mcp_clients SET expires_at = NULL WHERE client_id = ${request.clientId}`
            })
          )
          .pipe(defects),

      redeemCode: (codeHash) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              // The row lock makes a second presentation wait, then read `used_at` as set.
              const found = first(
                yield* rows(
                  CodeRow,
                  sql`
                    SELECT g.id, g.member_id, g.client_id, g.scopes, g.resource, g.revoked_at IS NOT NULL AS revoked,
                      c.expires_at, c.used_at IS NOT NULL AS reused, c.redirect_uri, c.code_challenge
                    FROM mcp_codes c JOIN mcp_grants g ON g.id = c.grant_id
                    WHERE c.code_hash = ${codeHash} FOR UPDATE OF c
                  `
                )
              )
              yield* sql`UPDATE mcp_codes SET used_at = ${yield* now} WHERE code_hash = ${codeHash} AND used_at IS NULL`
              return yield* Effect.transposeOption(
                Option.map(found, (row) =>
                  Effect.map(toGrant(row), (grant): RedeemedCode => ({
                    grant,
                    expiresAt: row.expires_at,
                    reused: row.reused,
                    redirectUri: row.redirect_uri,
                    codeChallenge: row.code_challenge
                  }))
                )
              )
            })
          )
          .pipe(defects),

      redeemRefreshToken: (tokenHash) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const found = first(
                yield* rows(
                  RefreshRow,
                  sql`
                    SELECT g.id, g.member_id, g.client_id, g.scopes, g.resource, g.revoked_at IS NOT NULL AS revoked,
                      t.expires_at, t.used_at IS NOT NULL AS reused
                    FROM mcp_tokens t JOIN mcp_grants g ON g.id = t.grant_id
                    WHERE t.token_hash = ${tokenHash} AND t.kind = 'refresh' FOR UPDATE OF t
                  `
                )
              )
              yield* sql`UPDATE mcp_tokens SET used_at = ${yield* now} WHERE token_hash = ${tokenHash} AND used_at IS NULL`
              return yield* Effect.transposeOption(
                Option.map(found, (row) =>
                  Effect.map(toGrant(row), (grant): Redeemed => ({
                    grant,
                    expiresAt: row.expires_at,
                    reused: row.reused
                  }))
                )
              )
            })
          )
          .pipe(defects),

      issueTokens: (grantId, tokens) =>
        Effect.gen(function* () {
          yield* sql`DELETE FROM mcp_tokens WHERE grant_id = ${grantId} AND expires_at <= ${yield* now}`
          yield* sql`
            INSERT INTO mcp_tokens (token_hash, kind, grant_id, expires_at) VALUES
              (${tokens.accessHash}, 'access', ${grantId}, ${DateTime.toDateUtc(tokens.accessExpiresAt)}),
              (${tokens.refreshHash}, 'refresh', ${grantId}, ${DateTime.toDateUtc(tokens.refreshExpiresAt)})
          `
        }).pipe(defects),

      revokeGrant: (grantId) =>
        Effect.gen(function* () {
          yield* sql`UPDATE mcp_grants SET revoked_at = ${yield* now} WHERE id = ${grantId} AND revoked_at IS NULL`
        }).pipe(defects),

      findAccessToken: (tokenHash) =>
        Effect.gen(function* () {
          const found = first(
            yield* rows(
              AccessRow,
              sql`
                SELECT g.member_id, g.client_id, g.scopes, g.resource
                FROM mcp_tokens t JOIN mcp_grants g ON g.id = t.grant_id
                WHERE t.token_hash = ${tokenHash} AND t.kind = 'access' AND t.expires_at > ${yield* now}
                  AND g.revoked_at IS NULL
              `
            )
          )
          return yield* Effect.transposeOption(
            Option.map(found, (row) =>
              Effect.map(scopesOf(row.scopes), (scopes): AccessRecord => ({
                memberId: row.member_id,
                clientId: row.client_id,
                scopes,
                resource: row.resource
              }))
            )
          )
        }).pipe(defects),

      listGrants: (memberId) =>
        rows(
          ListedRow,
          sql`
            SELECT id, client_id, client_name, scopes, created_at FROM mcp_grants
            WHERE member_id = ${memberId} AND revoked_at IS NULL ORDER BY created_at DESC, id
          `
        ).pipe(
          Effect.flatMap(
            Effect.forEach((row) =>
              Effect.map(scopesOf(row.scopes), (scopes): ConnectedClient => ({
                id: row.id,
                clientName: row.client_name,
                clientHost: hostOf(row.client_id),
                scopes,
                createdAt: row.created_at
              }))
            )
          ),
          defects
        ),

      revokeMemberGrant: (memberId, grantId) =>
        Effect.gen(function* () {
          const found = yield* sql`
            UPDATE mcp_grants SET revoked_at = COALESCE(revoked_at, ${yield* now})
            WHERE id = ${grantId} AND member_id = ${memberId} RETURNING id
          `
          return found.length > 0
        }).pipe(defects),

      createPersonalToken: (input) =>
        Effect.gen(function* () {
          const created = yield* rows(
            PersonalRow,
            sql`
              INSERT INTO personal_tokens (token_hash, member_id, name, scopes, created_at, expires_at)
              VALUES (${input.tokenHash}, ${input.memberId}, ${input.name}, ${input.scopes.join(" ")}, ${yield* now},
                ${DateTime.toDateUtc(input.expiresAt)})
              RETURNING id, name, scopes, created_at, expires_at
            `
          )
          // An INSERT ... RETURNING that succeeds returns its row.
          return yield* Effect.flatMap(Effect.fromOption(first(created)), toPersonal)
        }).pipe(defects),

      listPersonalTokens: (memberId) =>
        rows(
          PersonalRow,
          sql`
            SELECT id, name, scopes, created_at, expires_at FROM personal_tokens
            WHERE member_id = ${memberId} AND revoked_at IS NULL ORDER BY created_at DESC, id
          `
        ).pipe(Effect.flatMap(Effect.forEach(toPersonal)), defects),

      revokePersonalToken: (memberId, id) =>
        Effect.gen(function* () {
          const found = yield* sql`
            UPDATE personal_tokens SET revoked_at = COALESCE(revoked_at, ${yield* now})
            WHERE id = ${id} AND member_id = ${memberId} RETURNING id
          `
          return found.length > 0
        }).pipe(defects),

      findPersonalToken: (tokenHash) =>
        Effect.gen(function* () {
          const found = first(
            yield* rows(
              Schema.Struct({ member_id: MemberId, scopes: Scopes }),
              sql`
                SELECT member_id, scopes FROM personal_tokens
                WHERE token_hash = ${tokenHash} AND revoked_at IS NULL AND expires_at > ${yield* now}
              `
            )
          )
          return yield* Effect.transposeOption(
            Option.map(found, (row) =>
              Effect.map(scopesOf(row.scopes), (scopes) => ({ memberId: row.member_id, scopes }))
            )
          )
        }).pipe(defects)
    })
  })
)
