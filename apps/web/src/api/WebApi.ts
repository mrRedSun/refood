import {
  RefoodApi,
  type AlreadyInHousehold,
  type CreatedInvite,
  type HouseholdRequired,
  type SignInRequired,
  type HouseholdView,
  type SignedInMember
} from "@refood/domain"
import { Context, Effect, Layer, Option } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { HttpApi, HttpApiClient } from "effect/http-api"
import { ChatGroup } from "./agentContract.ts"
import { chatApi, type ChatApiShape } from "./chatApi.ts"
import { ApiUnavailable, callTimeout, transportFailures } from "./errors.ts"
import { planApi, type PlanApiShape } from "./planApi.ts"
import { CheckpointsGroup, PlansGroup, RecipesGroup, ShoppingListsGroup } from "./planContract.ts"

export { ApiUnavailable } from "./errors.ts"

/** The groups the web app calls that `RefoodApi` does not hold yet; see the contract files. */
class PendingApi extends HttpApi.make("refood-pending")
  .add(ChatGroup)
  .add(PlansGroup)
  .add(ShoppingListsGroup)
  .add(CheckpointsGroup)
  .add(RecipesGroup) {}

/** Everything the web app asks of apps/api. Views reach it through hooks, never by fetching. */
export interface WebApiShape extends ChatApiShape, PlanApiShape {
  /** The signed-in Member, or `SignInRequired` when the session cookie is missing or expired. */
  readonly me: Effect.Effect<SignedInMember, SignInRequired | ApiUnavailable>
  readonly signOut: Effect.Effect<void, ApiUnavailable>
  /** The Member's Household, or none while they have not created or joined one. */
  readonly currentHousehold: Effect.Effect<Option.Option<HouseholdView>, SignInRequired | ApiUnavailable>
  readonly createHousehold: (
    name: string
  ) => Effect.Effect<HouseholdView, SignInRequired | AlreadyInHousehold | ApiUnavailable>
  /** A single-use invite link to the Member's Household. Its token is shown only in this answer. */
  readonly createInvite: Effect.Effect<CreatedInvite, SignInRequired | HouseholdRequired | ApiUnavailable>
}

export class WebApi extends Context.Service<WebApi, WebApiShape>()("@refood/web/WebApi") {
  /**
   * The client derived from the `RefoodApi` contract, against the api at `baseUrl` (the page's own
   * origin in the app, so the session cookie goes with every request and writes carry its `Origin`).
   */
  static readonly layer = (baseUrl: string) =>
    Layer.effect(
      WebApi,
      Effect.gen(function* () {
        const client = yield* HttpApiClient.make(RefoodApi, { baseUrl })
        const pending = yield* HttpApiClient.make(PendingApi, { baseUrl })
        const http = yield* HttpClient.HttpClient
        return WebApi.of({
          ...chatApi(pending, http, baseUrl),
          ...planApi(pending),
          me: client.auth.me().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
          signOut: client.auth
            .signOut()
            .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
          currentHousehold: client.households.current().pipe(
            Effect.map(Option.some),
            Effect.timeout(callTimeout),
            Effect.catchTags({
              ...transportFailures,
              HouseholdRequired: () => Effect.succeed(Option.none<HouseholdView>())
            })
          ),
          createHousehold: (name) =>
            client.households
              .create({ payload: { name } })
              .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
          createInvite: client.households
            .createInvite()
            .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures))
        })
      })
    )

  /** The client over the browser's `fetch`. */
  static readonly live = (baseUrl: string) => WebApi.layer(baseUrl).pipe(Layer.provide(FetchHttpClient.layer))
}

export const withApi = <A, E>(f: (api: WebApiShape) => Effect.Effect<A, E>): Effect.Effect<A, E, WebApi> =>
  Effect.flatMap(Effect.service(WebApi), f)

/**
 * Each call as an Effect value that needs `WebApi`. The ones without arguments are constants, so a hook
 * that runs one gets the same Effect on every render.
 */
export const calls = {
  me: withApi((api) => api.me),
  signOut: withApi((api) => api.signOut),
  currentHousehold: withApi((api) => api.currentHousehold),
  createHousehold: (name: string) => withApi((api) => api.createHousehold(name)),
  createInvite: withApi((api) => api.createInvite),
  threads: withApi((api) => api.threads),
  createThread: withApi((api) => api.createThread),
  recipes: withApi((api) => api.recipes),
  currentList: withApi((api) => api.currentList)
} as const
