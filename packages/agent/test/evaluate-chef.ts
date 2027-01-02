// An opt-in check against the real model, run by hand and never by `pnpm check` or CI. It asks the
// chef a fixed set of questions in English and Ukrainian over an empty kitchen, needs no database,
// and reads the model from the same `MODEL_*` variables as the app (`.env.example`). The key is
// never printed. It spends a little of the allowance.
//
//   read -rs MODEL_API_KEY && export MODEL_API_KEY && pnpm chef:eval
//
// EVAL_CONCURRENCY (default 3) questions run at a time, each given up after EVAL_PATIENCE_SECONDS
// (default 150). EVAL_SAVE_RUNS=10 asks instead for "suggest one and save it", that many times in
// English and in Ukrainian, and counts the runs that showed one card and saved it once.
// EVAL_CARD_RUNS, EVAL_DATE_RUNS, EVAL_SHOW_RUNS and EVAL_PLACE_RUNS ask each question of that group
// that many times and count: no list beside a card, a right date, nothing written by a request to
// see, and no card said to be above the text. Start with two runs, which should keep a group near a
// minute.
// EVAL_STOP_RUNS and EVAL_GO_ON_RUNS stop a long answer before it said anything, after some text and
// after a card, and then ask in the same thread, that many times for each of those three in English
// and in Ukrainian: EVAL_STOP_RUNS for a KitchenNote, which must be all the chef does, and
// EVAL_GO_ON_RUNS to go on, which must bring the stopped work back.
// EVAL_SUGGEST_RUNS=1 asks the twenty fixed requests for new Recipes that many times and ends with
// the refusals by rule and the seconds to the first and the last card, to compare a change to the
// suggestions before and after, and EVAL_PRINT_RECIPES=1 beside it prints one `RECIPES <json>` line
// per request with the cards' full Recipes and the reply. With REFOOD_CHEF_ENGINE=claude-agent-sdk and REFOOD_CLAUDE_API_KEY
// or REFOOD_CLAUDE_API_KEY_FILE set, as the live chef runs, these questions and the default ones are answered by Claude
// (`REFOOD_CLAUDE_*`, `.env.example`); the other groups stay on the `MODEL_*` model.
// EVAL_REPLACE_RUNS=1 asks ten corrections, half in each language, of three dishes the chef
// suggested the turn before, and prints which earlier cards each new suggestion replaced against
// the ones the Member meant.
// EVAL_WEEK_RUNS=1 asks ten requests for a week of meals, half in each language, and counts those
// answered with the week's card and no table in the text.
// EVAL_NOTE_RUNS=10 has that many chats each, half in each language, for a lasting wish (one note
// added), a correction of a note the Household has (that note edited or removed, none added), a
// request for this time only (no note) and a wish in a chat that read outside text (a button, and no
// word of failure or of a page), and prints what was saved and what the chef said in each.
// EVAL_PREP_RUNS=1 asks for each of six fixed MealPreps that many times: a soup for five days, a
// breaded cutlet, three dishes with one meat, a large batch for the freezer, a limit of one hour, and
// a plan changed after cooking. It checks each against fixed days in the fridge, prints what was
// written and the reply, and counts the good ones. A long one takes minutes, so give it
// EVAL_PATIENCE_SECONDS=600. It runs on the engine REFOOD_CHEF_ENGINE names.
// EVAL_UKRAINIAN=1 asks 20 requests in Ukrainian and prints the slips by kind, on the engine
// REFOOD_CHEF_ENGINE names. For the figures before a change, copy `src/Ukrainian.ts`, this script and
// `test/support/{chef,ukrainian}Evaluation.ts` over a checkout of the older code and run it there.
import { todayAt } from "@refood/domain"
import { NodeFileSystem } from "@effect/platform-node"
import { Config, DateTime, Duration, Effect, Layer, Option } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient } from "effect/http"
import { ChefEngineSettings, ClaudeCode, ModelProviderLive, ModelProviderSettings } from "../src/index.ts"
import { evaluate, questions, saveQuestions, suggestionRequests, summary } from "./support/chefEvaluation.ts"
import { evaluateGroup, type Group } from "./support/kitchenEvaluation.ts"
import { evaluateNotes } from "./support/notesEvaluation.ts"
import { evaluateMealPreps } from "./support/mealPrepEvaluation.ts"
import { evaluateReplacements } from "./support/replaceEvaluation.ts"
import { evaluateWeeks } from "./support/weekEvaluation.ts"
import { refusedByTool } from "./support/refusals.ts"
import { evaluateStops } from "./support/stopEvaluation.ts"
import { evaluateUkrainian } from "./support/ukrainianEvaluation.ts"

const Model = ModelProviderLive.pipe(Layer.provide(Layer.mergeAll(FetchHttpClient.layer, SecureRandom.layerWebCrypto)))

const program = Effect.gen(function* () {
  const settings = yield* ModelProviderSettings
  const concurrency = yield* Config.Int("EVAL_CONCURRENCY").pipe(Config.withDefault(3))
  const patience = yield* Config.Int("EVAL_PATIENCE_SECONDS").pipe(Config.withDefault(150))
  const saveRuns = yield* Config.Int("EVAL_SAVE_RUNS").pipe(Config.withDefault(0))
  const suggestRuns = yield* Config.Int("EVAL_SUGGEST_RUNS").pipe(Config.withDefault(0))
  const printRecipes = yield* Config.Boolean("EVAL_PRINT_RECIPES").pipe(Config.withDefault(false))
  const groups: readonly (readonly [Group, number])[] = yield* Effect.forEach(
    [
      ["cards", "EVAL_CARD_RUNS"],
      ["dates", "EVAL_DATE_RUNS"],
      ["show", "EVAL_SHOW_RUNS"],
      ["place", "EVAL_PLACE_RUNS"]
    ] as const,
    ([group, variable]) =>
      Effect.map(Config.Int(variable).pipe(Config.withDefault(0)), (runs) => [group, runs] as const)
  )
  const stopRuns = {
    remember: yield* Config.Int("EVAL_STOP_RUNS").pipe(Config.withDefault(0)),
    goOn: yield* Config.Int("EVAL_GO_ON_RUNS").pipe(Config.withDefault(0))
  }
  const ukrainian = yield* Config.Boolean("EVAL_UKRAINIAN").pipe(Config.withDefault(false))
  const noteRuns = yield* Config.Int("EVAL_NOTE_RUNS").pipe(Config.withDefault(0))
  const replaceRuns = yield* Config.Int("EVAL_REPLACE_RUNS").pipe(Config.withDefault(0))
  const prepRuns = yield* Config.Int("EVAL_PREP_RUNS").pipe(Config.withDefault(0))
  const weekRuns = yield* Config.Int("EVAL_WEEK_RUNS").pipe(Config.withDefault(0))
  const engine = yield* ChefEngineSettings
  const chef =
    engine._tag === "Claude" && Option.isSome(engine.apiKey)
      ? Option.some(Layer.merge(Layer.succeed(ChefEngineSettings, engine), ClaudeCode.layer))
      : Option.none()
  console.log(
    `Model ${settings.primary.model}, reasoning effort ${Option.getOrElse(settings.primary.reasoningEffort, () => "the provider's default")}`
  )
  if (engine._tag === "Claude") {
    console.log(
      Option.isSome(chef)
        ? `Chef questions answered by Claude ${engine.model}, effort ${engine.effort}`
        : "REFOOD_CHEF_ENGINE asks for Claude but no REFOOD_CLAUDE_API_KEY is set: the chef questions stay on the model above"
    )
  }
  if (weekRuns > 0) {
    yield* evaluateWeeks(Model, {
      runs: weekRuns,
      concurrency,
      patience: Duration.seconds(patience),
      ...Option.match(chef, { onNone: () => ({}), onSome: (layer) => ({ chef: layer }) }),
      print: (line) => {
        console.log(line)
      }
    })
    return 0
  }
  if (replaceRuns > 0) {
    yield* evaluateReplacements(Model, {
      runs: replaceRuns,
      concurrency,
      patience: Duration.seconds(patience),
      ...Option.match(chef, { onNone: () => ({}), onSome: (layer) => ({ chef: layer }) }),
      print: (line) => {
        console.log(line)
      }
    })
    return 0
  }
  if (prepRuns > 0) {
    const judged = yield* evaluateMealPreps(Model, {
      ...Option.match(chef, { onNone: () => ({}), onSome: (layer) => ({ chef: layer }) }),
      runs: prepRuns,
      concurrency,
      patience: Duration.seconds(patience),
      today: todayAt(yield* DateTime.now),
      print: (line) => {
        console.log(line)
      }
    })
    return judged.every(({ problems }) => problems.length === 0) ? 0 : 1
  }
  if (ukrainian) {
    yield* evaluateUkrainian(Model, {
      ...Option.match(chef, { onNone: () => ({}), onSome: (layer) => ({ chef: layer }) }),
      concurrency,
      patience: Duration.seconds(patience),
      today: todayAt(yield* DateTime.now),
      print: (line) => {
        console.log(line)
      }
    })
    return 0
  }
  if (noteRuns > 0) {
    yield* evaluateNotes(Model, {
      runs: noteRuns,
      concurrency,
      patience: Duration.seconds(patience),
      print: (line) => {
        console.log(line)
      }
    })
    return 0
  }
  if (stopRuns.remember + stopRuns.goOn > 0) {
    yield* evaluateStops(Model, {
      runs: stopRuns,
      concurrency,
      patience: Duration.seconds(patience),
      print: (line) => {
        console.log(line)
      }
    })
    return 0
  }
  const selected = groups.filter(([, runs]) => runs > 0)
  if (selected.length > 0) {
    const today = todayAt(yield* DateTime.now)
    for (const [group, runs] of selected) {
      yield* evaluateGroup(Model, group, {
        runs,
        concurrency,
        patience: Duration.seconds(patience),
        today,
        print: (line) => {
          console.log(line)
        }
      })
    }
    return 0
  }
  const measured = yield* evaluate(Model, {
    concurrency,
    patience: Duration.seconds(patience),
    ...Option.match(chef, { onNone: () => ({}), onSome: (layer) => ({ chef: layer }) }),
    asked:
      suggestRuns > 0
        ? Array.from({ length: suggestRuns }, () => suggestionRequests).flat()
        : saveRuns === 0
          ? questions
          : saveQuestions.flatMap((question) => Array.from({ length: saveRuns }, () => question)),
    printRecipes: printRecipes && suggestRuns > 0,
    print: (line) => {
      console.log(line)
    }
  })
  const failed = measured.filter((turn) => turn.outcome !== "done").length
  console.log(refusedByTool(measured.flatMap((turn) => turn.tools)))
  if (suggestRuns > 0) {
    console.log(summary(measured))
  }
  console.log(`${String(measured.length - failed)} of ${String(measured.length)} questions answered`)
  if (saveRuns > 0) {
    for (const { locale } of saveQuestions) {
      const runs = measured.filter((turn) => turn.question.locale === locale)
      const good = runs.filter((turn) => turn.outcome === "done" && turn.saves === 1 && turn.dishes.length === 1)
      console.log(`[${locale}] saved with one card in ${String(good.length)} of ${String(runs.length)} runs`)
    }
  }
  return failed === 0 ? 0 : 1
}).pipe(
  Effect.provide(
    Layer.merge(ModelProviderSettings.layer, ChefEngineSettings.layer.pipe(Layer.provide(NodeFileSystem.layer)))
  ),
  // A settings error may repeat a value, so it is not printed.
  Effect.catch(() =>
    Effect.sync(() => {
      console.error("Check the MODEL_* and EVAL_* variables: MODEL_API_KEY is required.")
      return 2
    })
  )
)

process.exitCode = await Effect.runPromise(program)
