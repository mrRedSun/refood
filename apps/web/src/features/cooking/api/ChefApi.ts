import type { ChefEvent, ChefFailure, HouseholdRequired, PrepQuestionPayload, SignInRequired } from "@refood/domain"
import { RefoodApi, type Locale, type RecipeId, type RecipeRevisionId, type Servings } from "@refood/domain"
import { Context, Data, Effect, Layer, Option, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { type ApiUnavailable, requestFailures } from "../../../api/errors.ts"
import { streamed } from "../../../api/streamed.ts"

/** A mid-cook question, scoped to the revision on screen and the step the cook is on. */
export interface ChefQuestion {
  readonly recipeId: RecipeId
  readonly revisionId: RecipeRevisionId
  /** Zero-based. */
  readonly step: number
  readonly servings: Servings
  readonly locale: Locale
  readonly question: string
}

/**
 * Why an answer did not arrive whole: the model could not give one, the Recipe or revision is gone,
 * or the connection was lost.
 */
export class ChefUnavailable extends Data.TaggedError("ChefUnavailable")<{
  readonly reason: ChefFailure | "lost"
}> {}

export interface ChefApiShape {
  /** Streams the answer: `onText` receives each new piece. Interrupting it stops the answer. */
  readonly ask: (question: ChefQuestion, onText: (piece: string) => void) => Effect.Effect<void, ChefUnavailable>
  /** The same about a step of a MealPrep. */
  readonly askAboutPrep: (
    question: PrepQuestionPayload,
    onText: (piece: string) => void
  ) => Effect.Effect<void, ChefUnavailable>
}

const lost = () => Effect.fail(new ChefUnavailable({ reason: "lost" }))

/** Hands on the pieces of an answer, and fails unless it ended well. */
const answered = (
  answer: Stream.Stream<ChefEvent, ApiUnavailable | SignInRequired | HouseholdRequired>,
  onText: (piece: string) => void
): Effect.Effect<void, ChefUnavailable> =>
  answer.pipe(
    Stream.takeUntil((event) => event._tag !== "TextDelta"),
    Stream.tap((event) =>
      Effect.sync(() => {
        if (event._tag === "TextDelta") onText(event.text)
      })
    ),
    Stream.runLast,
    Effect.catchTags({ ApiUnavailable: lost, SignInRequired: lost, HouseholdRequired: lost }),
    Effect.flatMap((last) => {
      // A stream that ends on anything but a terminal event was cut short.
      if (Option.isNone(last) || last.value._tag === "TextDelta") return lost()
      return last.value._tag === "Done" ? Effect.void : Effect.fail(new ChefUnavailable({ reason: last.value.reason }))
    })
  )

export class ChefApi extends Context.Service<ChefApi, ChefApiShape>()("@refood/web/ChefApi") {
  /** Ask Chef over the `RefoodApi` contract, against the api at `baseUrl`. */
  static readonly layer = (baseUrl: string) =>
    Layer.effect(
      ChefApi,
      Effect.gen(function* () {
        const client = yield* HttpApiClient.make(RefoodApi, { baseUrl })
        return ChefApi.of({
          ask: (question, onText) =>
            answered(streamed(client.chat.chef({ payload: question }).pipe(Effect.catchTags(requestFailures))), onText),
          askAboutPrep: (question, onText) =>
            answered(
              streamed(client.chat.chefMealPrep({ payload: question }).pipe(Effect.catchTags(requestFailures))),
              onText
            )
        })
      })
    )

  /** The client over the browser's `fetch`. */
  static readonly live = (baseUrl: string) => ChefApi.layer(baseUrl).pipe(Layer.provide(FetchHttpClient.layer))
}

export const askChef = (question: ChefQuestion, onText: (piece: string) => void) =>
  Effect.flatMap(Effect.service(ChefApi), (api) => api.ask(question, onText))

export const askAboutPrep = (question: PrepQuestionPayload, onText: (piece: string) => void) =>
  Effect.flatMap(Effect.service(ChefApi), (api) => api.askAboutPrep(question, onText))
