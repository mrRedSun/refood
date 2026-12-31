# The app is the MCP authorization server, backed by Authelia

> The choice of Dynamic Client Registration is superseded by [ADR 0005](0005-client-id-metadata-documents.md).

MCP clients need to register themselves, and Authelia does not offer OAuth Dynamic Client Registration. The app therefore acts as an OAuth 2.1 authorization server for MCP, with Dynamic Client Registration and PKCE, and delegates sign-in to Authelia over OIDC. The built-in agent and outside clients use the same MCP server, so there is one tool surface and one set of permissions.

## Considered Options

- **Register each client statically in Authelia**: less code, but every new MCP client needs an operator to change configuration.

## Consequences

- We own a security-sensitive component: client registration, token issue, expiry and revocation.
- The MCP specification dated 2026-07-28 deprecates Dynamic Client Registration in favour of Client ID Metadata Documents, keeping registration as a fallback. [ADR 0005](0005-client-id-metadata-documents.md) settles this: Client ID Metadata Documents are preferred, and registration is the fallback.
