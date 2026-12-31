import { NodeServices } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, Layer, Logger } from "effect"
import { probe } from "../src/probe.ts"
import { VideoCollector } from "../src/VideoCollector.ts"
import { videoConfig } from "../src/VideoSettings.ts"
import { fakeTools } from "./fakeTools.ts"

const fromEnv = (env: Readonly<Record<string, string>>) => ConfigProvider.layer(ConfigProvider.fromEnv({ env }))

describe("video settings", () => {
  it.effect("has safe defaults and takes overrides from Config", () =>
    Effect.gen(function* () {
      const defaults = yield* videoConfig.pipe(Effect.provide(fromEnv({})))
      assert.deepStrictEqual(
        [defaults.maxDurationSeconds, defaults.maxVideoBytes, defaults.concurrency, defaults.nativeVideoBytes],
        [240, 200_000_000, 2, 0]
      )
      const changed = yield* videoConfig.pipe(Effect.provide(fromEnv({ REFOOD_IMPORT_MAX_VIDEO_SECONDS: "600" })))
      assert.strictEqual(changed.maxDurationSeconds, 600)
    })
  )

  it.effect.each([
    ["REFOOD_IMPORT_MAX_VIDEO_SECONDS", "86400"],
    ["REFOOD_IMPORT_CONCURRENCY", "0"],
    ["REFOOD_IMPORT_MAX_VIDEO_BYTES", "lots"]
  ] as const)("fails clearly on %s=%s", ([name, value]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(videoConfig.pipe(Effect.provide(fromEnv({ [name]: value }))))
      assert.strictEqual(error._tag, "ConfigError")
    })
  )
})

describe("probe", () => {
  it.live("prints counts and sizes only", () => {
    const logs: string[] = []
    const logger = Logger.layer([Logger.map(Logger.formatJson, (line) => void logs.push(line))])
    return Effect.gen(function* () {
      const tools = yield* fakeTools({})
      const metrics = yield* probe("see https://www.instagram.com/reel/Abc123/").pipe(
        Effect.provide(VideoCollector.layerWith(tools.settings).pipe(Layer.provide(NodeServices.layer)))
      )
      assert.deepStrictEqual([metrics.platform, metrics.frames, metrics.durationSeconds], ["instagram", 2, 24])
      for (const secret of ["instagram.com", "Abc123", "Secret", "борошна"]) {
        assert.notInclude(logs.join("\n"), secret)
      }
    }).pipe(Effect.provide(logger))
  })
})
