import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { NodeServices } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber, Layer, Logger, Option } from "effect"
import { type CollectStep, VideoCollector } from "../src/VideoCollector.ts"
import { defaultVideoSettings, type VideoSettings } from "../src/VideoSettings.ts"
import { VideoSource } from "../src/VideoSource.ts"
import { fakeTools, reelMetadata } from "./fakeTools.ts"

const reel = VideoSource.cases.Instagram.make({ kind: "reel", code: "Abc123" })
const short = VideoSource.cases.YouTube.make({ videoId: "abcDEF_1234" })

const collect = (settings: VideoSettings, source: VideoSource = reel) => {
  const steps: CollectStep[] = []
  return Effect.gen(function* () {
    const collector = yield* VideoCollector
    const evidence = yield* collector.collect(source, (step) => Effect.sync(() => void steps.push(step)))
    return { evidence, steps }
  }).pipe(Effect.provide(VideoCollector.layerWith(settings).pipe(Layer.provide(NodeServices.layer))))
}

const rejection = (settings: VideoSettings) =>
  collect(settings).pipe(
    Effect.flip,
    Effect.map((error) => (error._tag === "VideoRejected" ? error.reason : error._tag))
  )

const vtt = "WEBVTT\n\n00:00.000 --> 00:02.000\nзмішуємо 3 яйця\n"

/** Whether a process is still there. A zombie has already exited. */
const running = (pid: number): boolean => {
  const stat = `/proc/${String(pid)}/stat`
  return existsSync(stat) && !readFileSync(stat, "utf8").includes(") Z ")
}

describe("VideoCollector", () => {
  it.live("imports a one-entry Instagram playlist: caption kept, no comments asked, directory removed", () =>
    Effect.gen(function* () {
      const tools = yield* fakeTools({ vtt })
      const { evidence, steps } = yield* collect(tools.settings)
      assert.deepStrictEqual(steps, ["Downloading", "SamplingFrames"])
      assert.strictEqual(evidence.description, reelMetadata.description)
      assert.strictEqual(evidence.title, "Secret-title pancakes")
      assert.deepStrictEqual(evidence.transcripts, ["змішуємо 3 яйця"])
      assert.deepStrictEqual(evidence.captions, [])
      assert.strictEqual(evidence.frames.length, 2)
      assert.isTrue(Option.isNone(evidence.video))
      const calls = tools.read("calls").trim().split("\n")
      assert.strictEqual(calls.length, 3)
      assert.include(calls[0], "--use-extractors youtube,instagram")
      assert.include(calls[0], "-- https://www.instagram.com/reel/Abc123/")
      assert.include(calls[1], "--load-info-json")
      assert.deepStrictEqual(tools.leftovers(), [])
    })
  )

  it.live("collects a YouTube video's uploaded subtitles and comments, and the MP4 when it may be sent", () =>
    Effect.gen(function* () {
      const tools = yield* fakeTools({
        metadata: { title: "Borshch", description: "", duration: 30, subtitles: { uk: [] } },
        vtt,
        comments: { comments: [{ text: "2 буряки", author_is_uploader: true }] }
      })
      const { evidence } = yield* collect({ ...tools.settings, nativeVideoBytes: 1000 }, short)
      assert.deepStrictEqual(evidence.captions, ["змішуємо 3 яйця"])
      assert.deepStrictEqual(evidence.comments, [{ pinned: false, text: "2 буряки" }])
      assert.deepStrictEqual(
        Option.map(evidence.video, (bytes) => new TextDecoder().decode(bytes)),
        Option.some("video")
      )
    })
  )

  it.live("goes on without captions or comments", () =>
    Effect.gen(function* () {
      const tools = yield* fakeTools({ metadata: { title: "Soup" } })
      const { evidence } = yield* collect(tools.settings, short)
      assert.deepStrictEqual([evidence.captions, evidence.transcripts, evidence.comments], [[], [], []])
      assert.strictEqual(evidence.frames.length, 2)
    })
  )

  it.live("gives the tools none of the app's environment", () =>
    Effect.gen(function* () {
      const tools = yield* fakeTools({})
      process.env["REFOOD_TEST_SECRET"] = "do-not-leak"
      yield* collect(tools.settings)
      delete process.env["REFOOD_TEST_SECRET"]
      assert.notInclude(tools.read("env"), "do-not-leak")
      assert.include(tools.read("env"), "HOME=")
    })
  )

  it.live.each([
    ["a live video", { metadata: { is_live: true } }, "unsupportedSource", 1],
    ["an upcoming stream", { metadata: { live_status: "is_upcoming" } }, "unsupportedSource", 1],
    ["a declared duration over the limit", { metadata: { duration: 900 } }, "tooLong", 1],
    ["a multi-video post", { metadata: { entries: [{}, {}] } }, "unsupportedSource", 1],
    ["a rate limit", { stderr: "HTTP Error 429" }, "videoSiteBusy", 1],
    ["a server error", { stderr: "HTTP Error 503: Service Unavailable" }, "videoSiteBroken", 1],
    ["a refusal", { stderr: "HTTP Error 403: Forbidden" }, "videoSiteBlocked", 1],
    ["a sign-in wall", { stderr: "Login required" }, "videoSiteBlocked", 1],
    ["a private video", { stderr: "Private video" }, "sourceUnavailable", 1],
    ["a dead connection", { stderr: "Connection timed out" }, "videoSiteSilent", 1],
    ["an unexplained failure", { stderr: "Something else" }, "videoSiteUnclear", 1],
    ["a download yt-dlp skipped as too large", { media: "none" }, "tooLarge", 2],
    ["a measured duration over the limit", { duration: "900" }, "tooLong", 3],
    ["no finite duration", { duration: "N/A" }, "unsupportedSource", 3]
  ] as const)("refuses %s", ([, scenario, reason, calls]) =>
    Effect.gen(function* () {
      const tools = yield* fakeTools(scenario)
      assert.strictEqual(yield* rejection(tools.settings), reason)
      // Metadata refusals never reach a download.
      assert.isAtMost(tools.read("calls").trim().split("\n").length, calls + 1)
      assert.deepStrictEqual(tools.leftovers(), [])
    })
  )

  it.live("refuses a file over the size limit that yt-dlp let through", () =>
    Effect.gen(function* () {
      const tools = yield* fakeTools({ media: new Uint8Array(2000) })
      assert.strictEqual(yield* rejection({ ...tools.settings, maxVideoBytes: 1000 }), "tooLarge")
      assert.deepStrictEqual(tools.leftovers(), [])
    })
  )

  it.live("kills the tool's whole process group and removes the directory on interruption", () =>
    Effect.gen(function* () {
      const tools = yield* fakeTools({ media: "hang" })
      const fiber = yield* Effect.forkChild(collect(tools.settings))
      yield* Effect.sleep("20 millis").pipe(Effect.repeat({ until: () => tools.read("pid").endsWith("\n") }))
      const child = Number(tools.read("pid"))
      assert.isTrue(running(child))
      yield* Fiber.interrupt(fiber)
      assert.isFalse(running(child))
      assert.deepStrictEqual(tools.leftovers(), [])
    })
  )

  it.live("times a stuck tool out", () =>
    Effect.gen(function* () {
      const tools = yield* fakeTools({ media: "hang" })
      const settings = { ...tools.settings, timeouts: { ...tools.settings.timeouts, download: "300 millis" as const } }
      assert.strictEqual(yield* rejection(settings), "timedOut")
      assert.deepStrictEqual(tools.leftovers(), [])
    })
  )

  it.live("refuses settings whose videos do not fit the tmpfs budget", () =>
    Effect.gen(function* () {
      const tools = yield* fakeTools({})
      assert.strictEqual(yield* rejection({ ...tools.settings, concurrency: 3 }), "VideoBudgetExceeded")
    })
  )

  it.live("counts the space of waiting photos in the tmpfs budget", () =>
    Effect.gen(function* () {
      const tools = yield* fakeTools({})
      const videos = tools.settings.maxVideoBytes * tools.settings.concurrency
      assert.strictEqual(yield* rejection({ ...tools.settings, tmpfsBytes: videos }), "VideoBudgetExceeded")
    })
  )

  it.live("logs stages without the URL, the caption, the title or a tool's stderr", () => {
    const logs: string[] = []
    const logger = Logger.layer([Logger.map(Logger.formatJson, (line) => void logs.push(line))])
    return Effect.gen(function* () {
      yield* collect((yield* fakeTools({ vtt })).settings)
      yield* rejection((yield* fakeTools({ stderr: "HTTP Error 429 https://private.example/Secret-token" })).settings)
      const logged = logs.join("\n")
      assert.include(logged, "rateLimited")
      for (const secret of ["instagram.com", "Abc123", "Secret", "борошна", "private.example", "яйця"]) {
        assert.notInclude(logged, secret)
      }
    }).pipe(Effect.provide(logger))
  })
})

// ---------------------------------------------------------------------------------------------
// Real ffmpeg and ffprobe, on clips generated here.
// ---------------------------------------------------------------------------------------------

const clip = (path: string, size: string): Uint8Array => {
  const source = `testsrc=size=${size}:rate=5:duration=6`
  execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", source, "-c:v", "mpeg4", "-y", path])
  return readFileSync(path)
}

/** Width and height from a JPEG's start-of-frame marker. */
const jpegSize = (bytes: Uint8Array): readonly [number, number] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = 2; at + 9 < bytes.length; at += 2 + view.getUint16(at + 2)) {
    if (view.getUint8(at + 1) === 0xc0) {
      return [view.getUint16(at + 7), view.getUint16(at + 5)]
    }
  }
  return [0, 0]
}

describe("ffmpeg and ffprobe", () => {
  const real = (media: Uint8Array | undefined) =>
    Effect.gen(function* () {
      const tools = yield* fakeTools(media === undefined ? {} : { media })
      return {
        tools,
        settings: {
          ...tools.settings,
          ffmpeg: defaultVideoSettings.ffmpeg,
          ffprobe: defaultVideoSettings.ffprobe
        }
      }
    })

  it.live.each([
    ["a portrait Reel limited on its long edge", "720x1280", [432, 768]],
    ["a small video that is not enlarged", "180x320", [180, 320]]
  ] as const)("samples %s", ([, size, expected]) =>
    Effect.gen(function* () {
      const scratch = yield* fakeTools({})
      const { settings, tools } = yield* real(clip(scratch.at("clip.mp4"), size))
      const { evidence } = yield* collect(settings)
      assert.strictEqual(evidence.durationSeconds, 6)
      assert.strictEqual(evidence.frames.length, 3)
      assert.deepStrictEqual(jpegSize(evidence.frames[0] ?? new Uint8Array(4)), expected)
      assert.deepStrictEqual(tools.leftovers(), [])
    })
  )

  it.live.each([
    ["an HLS playlist naming another file", "#EXTM3U\n#EXTINF:6,\nfile:///TARGET\n#EXT-X-ENDLIST\n"],
    ["an HLS playlist naming a URL", "#EXTM3U\n#EXTINF:6,\nhttps://example.invalid/a.ts\n#EXT-X-ENDLIST\n"],
    ["a concat script naming another file", "ffconcat version 1.0\nfile 'TARGET'\n"]
  ] as const)("refuses %s posing as a video", ([, body]) =>
    Effect.gen(function* () {
      const scratch = yield* fakeTools({})
      const target = scratch.at("other.mp4")
      clip(target, "64x64")
      writeFileSync(scratch.at("list"), body.replace("TARGET", target))
      const { settings, tools } = yield* real(readFileSync(scratch.at("list")))
      assert.strictEqual(yield* rejection(settings), "unsupportedSource")
      assert.deepStrictEqual(tools.leftovers(), [])
    })
  )
})
