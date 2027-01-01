// An opt-in check of the Claude engine against a real Claude, run by hand and never by `pnpm check`
// or CI. Over a made-up Silpo and a made-up kitchen it asks for a week's cart of 35 ingredients, a
// changed recipe and a planned week, at `medium` and at `high` effort, and measures what came out
// right, the seconds, the tokens and the memory of the processes. Then it runs two carts at once
// for the memory of chats that answer together. It needs no database and no Silpo account, and reads Claude from the
// `REFOOD_CLAUDE_*` variables (`.env.example`). The key and the gateway's address are never printed.
// A run takes some minutes and spends some of the allowance.
//
//   REFOOD_CHEF_ENGINE=claude-agent-sdk node packages/agent/test/evaluate-claude.ts
//
// EVAL_EFFORTS (default "medium,high") names the efforts to compare, and EVAL_AT_ONCE (default 2)
// how many carts run together. Linux only: memory is read from /proc.
import { Config, ConfigProvider, Effect, FileSystem, Layer } from "effect"
import { ChefEngineSettings, ClaudeCode } from "../src/index.ts"
import { evaluateEfforts } from "./support/claudeEvaluation.ts"

const program = Effect.gen(function* () {
  const choice = yield* ChefEngineSettings
  if (choice._tag !== "Claude" || choice.apiKey._tag === "None") {
    console.log("Set REFOOD_CHEF_ENGINE=claude-agent-sdk and REFOOD_CLAUDE_API_KEY to run this check.")
    return
  }
  const efforts = yield* Config.String("EVAL_EFFORTS").pipe(Config.withDefault("medium,high"))
  const atOnce = yield* Config.Int("EVAL_AT_ONCE").pipe(Config.withDefault(2))
  yield* evaluateEfforts(
    choice,
    efforts.split(",").flatMap((effort) => (effort === "medium" || effort === "high" ? [effort] : [])),
    atOnce,
    (line) => {
      console.log(line)
    }
  )
}).pipe(
  Effect.provide(Layer.merge(ChefEngineSettings.layer, ClaudeCode.layer).pipe(Layer.provide(FileSystem.layerNoop({})))),
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv())
)

Effect.runPromise(program).catch((error: unknown) => {
  console.error(error instanceof Error ? error.name : "The evaluation failed")
  process.exitCode = 1
})
