# The agent can fill a Silpo cart but never check out

A Member connects their own Silpo account through the Silpo MCP server (`mcp.silpo.ua/mcp`) and grants the Household access to its cart. The agent applies cart changes at once, with no confirmation step: each change is shown as a diff and can be undone with one tap. Checkout is impossible for the agent, and anything that spends money or loyalty value, reserves something, or reads personal data is left out of its toolset entirely: those acts are not reversible, so they are not left to a prompt instruction or a model's judgement. A Member places the order themselves.

## Decision

- **Default deny.** `packages/silpo` exposes only tools on a closed allowlist, each by its exact remote name and as a typed method. A tool Silpo adds later is unreachable until someone adds it here, and a test asserts the exact list.
- **Allowed kinds:** product and category search, product details and availability, reading the cart, and adding, changing the quantity of and removing cart lines.
- **Excluded kinds**, whatever they are called: checkout, order placement, payment, gift certificates, applying or spending bonus points and other loyalty value, choosing or changing a delivery address, reserving or choosing a delivery slot, anything else that holds or reserves, profile, order history, and family. Promotions shown for a delivery address are excluded too, since they need the address.
- **Pinned schemas.** On each connection, the client hashes each allowlisted tool's name, description, `inputSchema` and `outputSchema` from `tools/list`, serialized as canonical JSON (RFC 8785) so a change of key order changes nothing, and compares the hash with the one pinned in the repository. A tool whose hash differs is refused with `SilpoToolChanged` until a person reviews the change and updates the pin. An allowlist by name does not protect against a change in what a tool does; the pin does.

The exact tool names and their pinned hashes are recorded in `packages/silpo` when it is built from a reviewed `tools/list` response, and this list of kinds is the rule they are checked against.

## Consequences

- A Silpo release that changes an allowlisted tool stops that tool until we review it. That is the intended failure: the cart stops filling, and nothing spends.
