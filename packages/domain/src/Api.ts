import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

/** The answer to a health check. */
export const Health = Schema.Struct({ status: Schema.Literal("ok") })
export type Health = typeof Health.Type

/** Endpoints that need no Member: health only, for now. */
export class SystemGroup extends HttpApiGroup.make("system", { topLevel: true }).add(
  HttpApiEndpoint.get("health", "/health", { success: Health })
) {}

/**
 * The `HttpApi` contract shared by `apps/api`, which serves it, and `apps/web`, which derives its
 * client from it. Later slices add their groups here.
 */
export class RefoodApi extends HttpApi.make("refood").add(SystemGroup) {}
