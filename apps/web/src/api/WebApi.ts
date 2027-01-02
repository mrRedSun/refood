import {
  RefoodApi,
  type AlreadyInHousehold,
  type ChefModelChoice,
  type CorrectedFood,
  type EstimatedFood,
  type FoodFiguresRefused,
  type FoodKey,
  type CreatedInvite,
  type HouseholdRequired,
  type SignInRequired,
  type HouseholdView,
  type MemberId,
  type MemberNotFound,
  type SignedInMember,
  type WhatsNewChange
} from "@refood/domain"
import { Context, Effect, Layer, Option } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { avatarApi, type AvatarApiShape } from "./avatarApi.ts"
import { chatApi, type ChatApiShape } from "./chatApi.ts"
import { chefModelApi, type ChefModelApiShape } from "./chefModelApi.ts"
import { connectionsApi, type ConnectionsApiShape } from "./connectionsApi.ts"
import { ApiUnavailable, callTimeout, transportFailures } from "./errors.ts"
import { kitchenNotesApi, type KitchenNotesApiShape } from "./kitchenNotesApi.ts"
import { mealPrepApi, type MealPrepApiShape } from "./mealPrepApi.ts"
import { pantryApi, type PantryApiShape } from "./pantryApi.ts"
import { planApi, type PlanApiShape } from "./planApi.ts"
import { pushApi, type PushApiShape } from "./pushApi.ts"
import { silpoApi, type SilpoApiShape } from "./silpoApi.ts"
import { whatsNewApi, type WhatsNewApiShape } from "./whatsNewApi.ts"
import { wholeBodies } from "./wholeBodies.ts"

export { ApiUnavailable } from "./errors.ts"

/** Everything the web app asks of apps/api. Views reach it through hooks, never by fetching. */
export interface WebApiShape
  extends
    AvatarApiShape,
    ChatApiShape,
    ChefModelApiShape,
    ConnectionsApiShape,
    KitchenNotesApiShape,
    MealPrepApiShape,
    PantryApiShape,
    PlanApiShape,
    PushApiShape,
    SilpoApiShape,
    WhatsNewApiShape {
  /** The estimated figures of the foods in the Recipes the Member can see. */
  readonly foodEstimates: Effect.Effect<readonly EstimatedFood[], SignInRequired | HouseholdRequired | ApiUnavailable>
  /** The Household's own figures for foods, which count before the reference list and estimates. */
  readonly foodCorrections: Effect.Effect<readonly CorrectedFood[], SignInRequired | HouseholdRequired | ApiUnavailable>
  readonly correctFood: (
    food: CorrectedFood
  ) => Effect.Effect<void, SignInRequired | HouseholdRequired | FoodFiguresRefused | ApiUnavailable>
  readonly resetFood: (key: FoodKey) => Effect.Effect<void, SignInRequired | HouseholdRequired | ApiUnavailable>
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
  /** Removes a Member from the Household: another one, or the caller, who then leaves it. */
  readonly removeMember: (
    memberId: MemberId
  ) => Effect.Effect<void, SignInRequired | HouseholdRequired | MemberNotFound | ApiUnavailable>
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
        const client = yield* HttpApiClient.make(RefoodApi, { baseUrl, transformClient: wholeBodies })
        const http = (yield* HttpClient.HttpClient).pipe(
          HttpClient.mapRequest(HttpClientRequest.prependUrl(baseUrl)),
          HttpClient.filterStatusOk
        )
        return WebApi.of({
          ...avatarApi(client),
          ...chatApi(client),
          ...chefModelApi(client),
          ...connectionsApi(client),
          ...kitchenNotesApi(client),
          ...mealPrepApi(client),
          ...pantryApi(client),
          ...planApi(client),
          ...pushApi(client),
          ...silpoApi(client),
          ...whatsNewApi(client, http),
          me: client.auth.me().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
          foodEstimates: client.foods
            .estimates()
            .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
          foodCorrections: client.foods
            .corrections()
            .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
          correctFood: (food) =>
            client.foods
              .correct({ payload: food })
              .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
          resetFood: (key) =>
            client.foods
              .reset({ payload: { key } })
              .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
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
            .pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
          removeMember: (memberId) =>
            client.households
              .removeMember({ params: { memberId } })
              .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures))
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
  foodEstimates: withApi((api) => api.foodEstimates),
  foodCorrections: withApi((api) => api.foodCorrections),
  currentHousehold: withApi((api) => api.currentHousehold),
  createHousehold: (name: string) => withApi((api) => api.createHousehold(name)),
  createInvite: withApi((api) => api.createInvite),
  removeMember: (memberId: MemberId) => withApi((api) => api.removeMember(memberId)),
  chefModel: withApi((api) => api.chefModel),
  chooseChefModel: (choice: ChefModelChoice) => withApi((api) => api.chooseChefModel(choice)),
  resetChefModel: withApi((api) => api.resetChefModel),
  uploadPicture: (bytes: Uint8Array) => withApi((api) => api.uploadPicture(bytes)),
  threads: withApi((api) => api.threads),
  createThread: withApi((api) => api.createThread),
  currentList: withApi((api) => api.currentList),
  pantry: withApi((api) => api.pantry),
  kitchenNotes: withApi((api) => api.kitchenNotes),
  activeMealPreps: withApi((api) => api.mealPreps("active")),
  archivedMealPreps: withApi((api) => api.mealPreps("archived")),
  pictures: withApi((api) => api.pictures),
  removePicture: withApi((api) => api.removePicture),
  pushAvailability: withApi((api) => api.pushAvailability),
  unsubscribePush: withApi((api) => api.unsubscribePush),
  silpoStatus: withApi((api) => api.silpoStatus),
  whatsNew: withApi((api) => api.whatsNew),
  changeWhatsNew: (change: WhatsNewChange) => withApi((api) => api.changeWhatsNew(change)),
  appPage: withApi((api) => api.appPage),
  mcpClients: withApi((api) => api.mcpClients),
  personalTokens: withApi((api) => api.personalTokens),
  telegramAccounts: withApi((api) => api.telegramAccounts)
} as const
