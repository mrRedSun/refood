# MCP clients identify themselves with Client ID Metadata Documents

ADR 0003 made the app an OAuth 2.1 authorization server for MCP with Dynamic Client Registration, and left open how to support the newer method. The MCP specification dated 2026-07-28 deprecates Dynamic Client Registration in favour of Client ID Metadata Documents (CIMD), keeping registration as a fallback. We make CIMD the preferred way for an MCP client to identify itself to refood, and keep Dynamic Client Registration only for clients that do not support it yet. The same choice applies the other way round: refood identifies itself to Silpo with one app-wide client, by CIMD where Silpo supports it.

This supersedes the open question in ADR 0003; the rest of ADR 0003 stands.

## Decision

- A CIMD `client_id` is an `https` URL. The server fetches the document through the guarded fetcher, caches it for a bounded time, and checks that every `redirect_uri` in a request is listed in it.
- Dynamic Client Registration stays, rate-limited per address, and a registration that is never used to authorize expires after 24 hours.
- The consent screen shows the `client_id` host and the redirect host, not only `client_name`, because any client can call itself "Claude".
- Authorization responses carry `iss` (RFC 9207).

### refood as a Silpo client

- refood registers one OAuth client with Silpo for the whole app, not one per Household or Member.
- It identifies itself by a metadata document that `apps/api` serves, where Silpo's authorization server metadata advertises `client_id_metadata_document_supported`, and registers once with Dynamic Client Registration otherwise.
- Stored client credentials are keyed by the issuer in Silpo's authorization server metadata. A different issuer starts a new registration, and credentials are never sent to an issuer that did not issue them. The client checks `iss` in each authorization response against that issuer.
- Each SilpoConnection holds one Member's tokens, issued to that one client.

## Consequences

- We fetch documents from addresses that clients choose, so the guarded fetcher's rules (`https`, public addresses only, pinned DNS, size and time limits) apply to this path too.
