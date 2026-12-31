# The agent can fill a Silpo cart but never check out

A Member connects their own Silpo account through the Silpo MCP server (`mcp.silpo.ua/mcp`) and grants the Household access to its cart. The agent applies cart changes at once, with no confirmation step: each change is shown as a diff and can be undone with one tap. Checkout is impossible for the agent, and anything that spends money or loyalty value, reserves something, or reads personal data is left out of its toolset entirely: those acts are not reversible, so they are not left to a prompt instruction or a model's judgement. A Member places the order themselves.

## Decision

- **Default deny.** `packages/silpo` exposes only tools on a closed allowlist, each by its exact remote name and as a typed method. A tool Silpo adds later is unreachable until someone adds it here, and a test asserts the exact list.
- **Allowed kinds:** product and category search, product details and availability, reading the cart, and adding, changing the quantity of and removing cart lines.
- **Excluded kinds**, whatever they are called: checkout, order placement, payment, gift certificates, applying or spending bonus points and other loyalty value, choosing or changing a delivery address, reserving or choosing a delivery slot, anything else that holds or reserves, profile, order history, and family. Promotions shown for a delivery address are excluded too, since they need the address.
- **Pinned schemas.** On each connection, the client hashes each allowlisted tool's name, description, `inputSchema` and `outputSchema` from `tools/list`, serialized as canonical JSON (RFC 8785) so a change of key order changes nothing, and compares the hash with the one pinned in the repository. A tool whose hash differs is refused with `SilpoToolChanged` until a person reviews the change and updates the pin. An allowlist by name does not protect against a change in what a tool does; the pin does.

## Reviewed live tools (MCP `2026-07-28`)

The live `tools/list` response from `https://mcp.silpo.ua/mcp` was reviewed against the rules above and pinned in `packages/silpo/src/Allowlist.ts`:

| Method | Remote tool | Kind | Pinned SHA-256 |
| --- | --- | --- | --- |
| `searchProducts` | `silpo_find_products_batch` | `ProductSearch` | `dcad7d978d70fe877d4d9fdc34617f6cac8cf213667f4548801678af07e6acc9` |
| `productDetails` | `silpo_get_product_details` | `ProductDetails` | `0964f3798293342b8ae105d40cacb3eca1371f2288ac46039055322fe19b2aeb` |
| `getMyCart` | `silpo_get_my_shopping_cart` | `CartRead` | `3cd4b8f5f3351929d8a2198d25fc2a69f356d7e0e740268337c4d04eecbf2fd9` |
| `readCart` | `silpo_get_shopping_cart_by_id` | `CartRead` | `8058fae12aac9aac8b69d44684f87e738ffcd8c38af8c6141848df502aa2410e` |
| `addCartItem` | `silpo_add_cart_products` | `CartAddItem` | `3b28d9ac8d387a1051f446cb66512dd41bf85137c18cf24952d708868d80a1da` |
| `updateCartItem` | `silpo_update_cart_products` | `CartUpdateItem` | `60bfb94571935ecc0c88ea33073f135e52f3acb13f828b2d05d1128ab9a49afa` |
| `removeCartItem` | `silpo_remove_cart_products` | `CartRemoveItem` | `1c949c985f02b6b35914d5c343dbf7c7838cc8f6ff01920009c665e010bb5835` |

### Notable exclusions from the candidate review

- `silpo_create_shopping_cart` is **excluded**: its `inputSchema` requires choosing a delivery address (`addressType`, `latitude`, `longitude`, `city`, `street`, `house`, `district`), `deliveryType`, `branchId`, and `timeslot`, which falls under excluded delivery-address and delivery-slot kinds. When `silpo_get_my_shopping_cart` reports `exists: false`, refood fails with `SilpoNoActiveCart` and guides the Member to start a cart in Silpo first.
- `silpo_get_products` is **excluded**: refood searches by product terms via `silpo_find_products_batch`, and `silpo_get_products` requires category, set, or promotion filters without text search; omitting it keeps the allowlist minimal and avoids promotion browsing.
- `silpo_get_shopping_cart_by_id` returns additional fields (`loyalty`, `checkoutWebLink`, `checkoutMobileLink`, payment/calculation details); `packages/silpo` parses only cart lines and the active branch/delivery/timeslot search context, dropping the rest at the schema boundary.

## Consequences

- A Silpo release that changes an allowlisted tool stops that tool until we review it. That is the intended failure: the cart stops filling, and nothing spends.
- A Member with no active Silpo cart yet must open Silpo once to pick their store or delivery slot before refood can search branch inventory or fill the cart.
