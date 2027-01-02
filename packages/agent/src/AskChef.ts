import { modelFailureOf } from "./ModelFailure.ts"
import { OpenAiLanguageModel } from "@effect/ai-openai-compat"
import {
  ChefEvent,
  type FoodConstraints,
  type Locale,
  type MealPrep,
  type RecipeContent,
  scaleRecipe,
  type Servings,
  todayAt,
  stepSentence,
  ModelFailure,
  modelCauses,
  outageAnnotations,
  quotaAnnotations
} from "@refood/domain"
import { Context, Data, DateTime, Duration, Effect, Layer, Option, Queue, Stream, Schema } from "effect"
import { LanguageModel, type Response, type AiError } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { diagnose } from "./Diagnosis.ts"
import { withModelSession } from "./ModelProvider.ts"
import { quote, quotingRule } from "./Quoting.ts"
import { makeMender } from "./Ukrainian.ts"
import { culinary } from "./skills/culinary.ts"
import { ukrainian } from "./skills/ukrainian.ts"

/** What is being cooked, as the cook sees it. */
export type OnScreen =
  | {
      readonly _tag: "Recipe"
      /** The RecipeRevision on screen, in its own servings. */
      readonly content: RecipeContent
      /** The step on screen, zero-based. */
      readonly step: number
      /** The servings the cook scaled the Recipe to. */
      readonly servings: Servings
    }
  | {
      readonly _tag: "MealPrep"
      readonly content: MealPrep["content"]
      readonly step: number
      /** What cooks by itself meanwhile. Nothing is left of a timer that has ended. */
      readonly cooking: readonly { readonly name: string; readonly minutesLeft: number }[]
    }

/** One question asked while cooking. */
export interface ChefQuestion {
  readonly onScreen: OnScreen
  readonly locale: Locale
  /** The Member's own words. */
  readonly question: string
  /** What the people eating must not or would rather not eat. */
  readonly food: readonly FoodConstraints[]
}

export interface ChefLimits {
  readonly timeout: Duration.Duration
  /** Output tokens, reasoning included. */
  readonly maxOutputTokens: number
}

export const defaultChefLimits: ChefLimits = { timeout: Duration.minutes(1), maxOutputTokens: 2048 }

/** Ends an answer early. It stays inside the service, which turns it into the `Failed` element. */
class AnswerStopped extends Data.TaggedError("AnswerStopped")<{
  readonly reason: string
  /** What the Member is told. */
  readonly told: "unavailable" | "quotaExhausted" | ModelFailure
}> {}

const stop = (reason: string, told: AnswerStopped["told"] = "unavailable") => new AnswerStopped({ reason, told })

const stopped = (error: AiError.AiError) => {
  const failure = modelFailureOf(error)
  return stop(diagnose(error), failure === "replyIncomplete" ? "unavailable" : failure)
}

const languageName: Record<Locale, string> = { en: "English", uk: "Ukrainian" }

/** The system prompt of an answer. */
export const chefInstructions = (locale: Locale): string =>
  [
    "You are the chef beside someone who is cooking right now, reading your answer on a phone with busy hands.",
    "Answer their question about the recipe or meal prep and the step they are on, in two or three short sentences, most urgent first.",
    "Use the recipe's own amounts, times and temperatures, which are already scaled to their servings. When the recipe doesn't say, say so and label the advice as yours.",
    "You cannot change the recipe, the cart or anything else, so never say that you did.",
    "Calories and macros, if you give any, are for one person's serving and you say so, never for the whole dish.",
    `Answer in the language they write in; their app is set to ${languageName[locale]}.`,
    quotingRule,
    culinary.instructions,
    ...(locale === "uk" ? [ukrainian.instructions] : [])
  ].join("\n\n")

const recipeOnScreen = (
  { content, servings, step }: Extract<OnScreen, { readonly _tag: "Recipe" }>,
  locale: Locale
) => {
  const scaled = scaleRecipe(content, servings)
  return {
    title: scaled.title,
    servings: scaled.servings,
    ingredients: scaled.ingredients.map((ingredient) => ({
      name: ingredient.name,
      amount: Option.getOrNull(ingredient.amount),
      estimated: Option.isSome(ingredient.confidence) && ingredient.confidence.value._tag === "Estimated"
    })),
    steps: scaled.steps.map((entry, index) => ({ number: index + 1, text: stepSentence(entry, locale) })),
    currentStep: step + 1
  }
}

const prepOnScreen = ({ content, cooking, step }: Extract<OnScreen, { readonly _tag: "MealPrep" }>) => ({
  title: content.title,
  dishes: content.dishes.map(({ name }, index) => ({ number: index + 1, name })),
  steps: content.steps.map((entry, index) => ({
    number: index + 1,
    title: entry.title,
    dishes: entry.dishes.map((dish) => dish + 1),
    actions: entry.actions.map(({ text }) => text),
    uses: (entry.uses ?? []).map(({ dishes, food }) => ({
      food,
      dishes: dishes.map(({ amount, dish }) => ({ dish: dish + 1, amount: amount ?? null }))
    })),
    minutes: entry.minutes,
    heat: entry.heat ?? null,
    doneWhen: entry.doneWhen ?? null,
    timer: entry.timer ?? null,
    note: entry.note ?? null
  })),
  currentStep: step + 1,
  cookingByItself: cooking
})

/** What is on screen as data, with the current step named by its number. */
const asData = ({ food, locale, onScreen }: ChefQuestion) => ({
  ...(onScreen._tag === "Recipe" ? recipeOnScreen(onScreen, locale) : prepOnScreen(onScreen)),
  allergies: [...new Set(food.flatMap(({ allergies }) => allergies))],
  dislikes: [...new Set(food.flatMap(({ dislikes }) => dislikes))]
})

const named: Record<OnScreen["_tag"], string> = { Recipe: "recipe", MealPrep: "meal prep" }

/**
 * Ask Chef: answers one question about the step on screen. It is a model call without tools, so
 * nothing written in an imported Recipe can change data.
 */
export class AskChef extends Context.Service<
  AskChef,
  {
    /** The answer in pieces, then exactly one `Done` or `Failed`. Closing the stream stops the model. */
    readonly ask: (question: ChefQuestion) => Stream.Stream<ChefEvent>
  }
>()("@refood/agent/AskChef") {
  static readonly layerWith = (limits: ChefLimits) =>
    Layer.effect(
      AskChef,
      Effect.gen(function* () {
        const model = yield* LanguageModel.LanguageModel
        const random = yield* SecureRandom.SecureRandom

        const answer = (question: ChefQuestion, emit: (event: ChefEvent) => Effect.Effect<void>) =>
          Effect.gen(function* () {
            const heard: { said: boolean; finish: Response.FinishReason | undefined } = {
              said: false,
              finish: undefined
            }
            const mender = makeMender(todayAt(yield* DateTime.now))
            const show = (text: string) => (text === "" ? Effect.void : emit(ChefEvent.cases.TextDelta.make({ text })))
            yield* model
              .streamText({
                prompt: [
                  { role: "system", content: chefInstructions(question.locale) },
                  {
                    role: "user",
                    content: `The ${named[question.onScreen._tag]} on screen:\n${quote(asData(question))}`
                  },
                  { role: "user", content: question.question }
                ]
              })
              .pipe(
                Stream.mapError(stopped),
                Stream.runForEach((part) => {
                  if (part.type === "text-delta") {
                    heard.said ||= part.delta.trim() !== ""
                    return show(mender.push(part.delta))
                  }
                  if (part.type === "finish") {
                    heard.finish = part.reason
                  }
                  return part.type === "error"
                    ? Effect.fail(stop(`error in the stream: ${diagnose(part.error)}`, "modelBroken"))
                    : Effect.void
                }),
                // What was held back is shown even when the stream failed.
                Effect.ensuring(Effect.suspend(() => show(mender.flush()))),
                withModelSession(yield* random.uuidV4()),
                OpenAiLanguageModel.withConfigOverride({ max_output_tokens: limits.maxOutputTokens })
              )
            // An empty, blocked or cut off answer is not one to cook by.
            const { finish, said } = heard
            if (!said || finish === undefined || finish === "length" || finish === "content-filter") {
              yield* stop(finish ?? "Unfinished")
            }
          }).pipe(
            Effect.timeoutOrElse({
              duration: limits.timeout,
              orElse: () => Effect.fail(stop("TimedOut", "modelSilent"))
            }),
            Effect.matchEffect({
              onSuccess: () => emit(ChefEvent.cases.Done.make({})),
              onFailure: ({ reason, told }) =>
                Effect.logWarning("Ask Chef stopped", {
                  reason,
                  ...(Schema.is(ModelFailure)(told) ? outageAnnotations("model", modelCauses[told]) : {}),
                  ...(told === "quotaExhausted" ? quotaAnnotations : {})
                }).pipe(Effect.andThen(emit(ChefEvent.cases.Failed.make({ reason: told }))))
            })
          )

        const ask = (question: ChefQuestion): Stream.Stream<ChefEvent> =>
          Stream.callback<ChefEvent>(
            (queue) =>
              answer(question, (event) => Effect.asVoid(Queue.offer(queue, event))).pipe(
                Effect.andThen(Queue.end(queue))
              ),
            { bufferSize: 64 }
          )

        return AskChef.of({ ask })
      })
    )

  static readonly layer = AskChef.layerWith(defaultChefLimits)
}
