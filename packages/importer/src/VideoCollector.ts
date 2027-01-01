// Steps 2 to 7 of the video pipeline (docs/ARCHITECTURE.md, "packages/importer"): from a VideoSource to the evidence
// the model reads, in a job directory that is gone by the time the evidence is returned.
import { clipText, type ImportFailure, importOutageOf, outageAnnotations } from "@refood/domain"
import { Clock, Context, Data, Effect, FileSystem, Layer, Option, Schema, Semaphore } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { type MediaTool, runTool, ToolFailed } from "./MediaProcess.ts"
import {
  demuxerFor,
  ffmpegArgs,
  ffprobeArgs,
  frameInterval,
  isLive,
  isTooLong,
  maxFrames,
  probeDuration,
  selectSingleVideo,
  VideoMetadata,
  type ToolFailureReason,
  ytDlpArgs
} from "./MediaRules.ts"
import { checkBudget, videoConfig, type VideoSettings } from "./VideoSettings.ts"
import { canonicalUrl, type VideoSource } from "./VideoSource.ts"
import { type AuthorComment, authorComments, CommentsInfo, vttText } from "./VideoText.ts"

/** Everything collected from one video. The text in it is untrusted data. */
export interface VideoEvidence {
  readonly durationSeconds: number
  readonly title: string
  /** The post's own text: an Instagram caption or a YouTube description. */
  readonly description: string
  /** Subtitles someone uploaded. */
  readonly captions: readonly string[]
  /** The platform's automatic captions. */
  readonly transcripts: readonly string[]
  readonly comments: readonly AuthorComment[]
  /** JPEG frames, `frameIntervalSeconds` apart. */
  readonly frames: readonly Uint8Array[]
  readonly frameIntervalSeconds: number
  /** The MP4 itself, when it is small enough to send to the model. */
  readonly video: Option.Option<Uint8Array>
}

/** The step a collection has reached, after the metadata. */
export type CollectStep = "Downloading" | "SamplingFrames"

export class VideoRejected extends Data.TaggedError("VideoRejected")<{
  readonly reason: ImportFailure
  /** The limit a `tooLong` video is over. */
  readonly maxVideoSeconds?: number
}> {}

const reject = (reason: ImportFailure) => Effect.fail(new VideoRejected({ reason }))

const refuseWhen = (refused: boolean, reason: ImportFailure) => (refused ? reject(reason) : Effect.void)

const refuseLonger = (durationSeconds: number, maxVideoSeconds: number) =>
  isTooLong(durationSeconds, maxVideoSeconds)
    ? Effect.fail(new VideoRejected({ reason: "tooLong", maxVideoSeconds }))
    : Effect.void

const required = <A>(value: Option.Option<A>, reason: ImportFailure) =>
  Option.match(value, { onNone: () => reject(reason), onSome: (present: A) => Effect.succeed(present) })

/** The metadata of the one video a source names. */
const singleVideo = (json: string) => {
  const selection = selectSingleVideo(json)
  switch (selection._tag) {
    case "Single":
      return Effect.succeed(selection.info)
    case "Multiple":
      return reject("unsupportedSource")
    case "Invalid":
      return reject("sourceUnavailable")
  }
}

/** What a failed `yt-dlp` says about the video's site. */
const siteFailure = (
  reason: Exclude<ToolFailureReason, "commandMissing" | "outputLimit" | "timedOut">
): ImportFailure => {
  switch (reason) {
    case "rateLimited":
      return "videoSiteBusy"
    case "serverError":
      return "videoSiteBroken"
    case "forbidden":
    case "loginRequired":
      return "videoSiteBlocked"
    case "networkTimeout":
      return "videoSiteSilent"
    case "unavailable":
      return "sourceUnavailable"
    case "failed":
      return "videoSiteUnclear"
  }
}

/** What a failed tool means to the Member. A file `ffmpeg` cannot read is not a video we support. */
const failureOf = (error: ToolFailed): ImportFailure => {
  switch (error.reason) {
    case "timedOut":
      return "timedOut"
    case "outputLimit":
      return "tooLarge"
    // The image lacks a tool it needs.
    case "commandMissing":
      return "internal"
    case "rateLimited":
    case "serverError":
    case "forbidden":
    case "loginRequired":
    case "networkTimeout":
    case "unavailable":
    case "failed":
      return error.tool === "yt-dlp" ? siteFailure(error.reason) : "unsupportedSource"
  }
}

const maxMetadataBytes = 4 * 1024 * 1024
const maxCommentsBytes = 8 * 1024 * 1024
const maxSubtitleBytes = 2 * 1024 * 1024
const maxSubtitleFiles = 6
const maxFrameBytes = 2 * 1024 * 1024

const decodeMetadata = Schema.decodeUnknownOption(VideoMetadata)
const decodeComments = Schema.decodeUnknownOption(CommentsInfo)

export class VideoCollector extends Context.Service<
  VideoCollector,
  {
    readonly collect: (
      source: VideoSource,
      onStep: (step: CollectStep) => Effect.Effect<void>
    ) => Effect.Effect<VideoEvidence, VideoRejected>
  }
>()("@refood/importer/VideoCollector") {
  static readonly layerWith = (settings: VideoSettings) =>
    Layer.effect(
      VideoCollector,
      Effect.gen(function* () {
        yield* checkBudget(settings)
        const files = yield* FileSystem.FileSystem
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const permits = yield* Semaphore.make(settings.concurrency)

        /** The content of a file, when it exists and is within the limit. */
        const readBounded = (path: string, maxBytes: number) =>
          files.stat(path).pipe(
            Effect.flatMap((info) =>
              Number(info.size) > maxBytes
                ? Effect.succeed(Option.none<Uint8Array>())
                : files.readFile(path).pipe(Effect.map(Option.some))
            ),
            Effect.orElseSucceed(() => Option.none<Uint8Array>())
          )

        const names = (directory: string) =>
          files.readDirectory(directory).pipe(
            Effect.map((entries) => [...entries].sort()),
            Effect.orElseSucceed(() => new Array<string>())
          )

        const work = Effect.fnUntraced(function* (
          source: VideoSource,
          onStep: (step: CollectStep) => Effect.Effect<void>
        ) {
          const platform = source._tag === "YouTube" ? "youtube" : "instagram"
          // The stage, outcome and counts only: never a URL, a caption or a tool's output.
          const log = (stage: string, outcome: string, counts: Readonly<Record<string, number | string>> = {}) =>
            Effect.logInfo("video stage").pipe(Effect.annotateLogs({ platform, stage, outcome, ...counts }))

          const directory = yield* files
            .makeTempDirectoryScoped({
              prefix: "refood-import-",
              ...Option.match(settings.tmpDirectory, { onNone: () => ({}), onSome: (at) => ({ directory: at }) })
            })
            .pipe(Effect.orDie) // The configured tmpfs exists and is writable, or the deployment is broken.

          const run = (
            tool: MediaTool,
            stage: string,
            args: readonly string[],
            timeout: VideoSettings["timeouts"]["probe"],
            maxStdoutBytes = 64 * 1024
          ) => {
            const executable = { "yt-dlp": settings.ytDlp, ffmpeg: settings.ffmpeg, ffprobe: settings.ffprobe }[tool]
            return runTool(spawner, {
              tool,
              executable,
              args,
              directory,
              path: settings.path,
              timeout,
              maxStdoutBytes
            }).pipe(Effect.tapError((error) => log(stage, "failed", { tool, reason: error.reason })))
          }

          const url = canonicalUrl(source)
          const output = `${directory}/source.%(ext)s`
          const snapshot = `${directory}/source.info.json`

          const raw = yield* run(
            "yt-dlp",
            "metadata",
            ytDlpArgs.metadata(url),
            settings.timeouts.metadata,
            maxMetadataBytes
          )
          const info = yield* singleVideo(raw)
          const metadata = yield* required(decodeMetadata(info), "sourceUnavailable")
          yield* refuseWhen(isLive(metadata), "unsupportedSource")
          yield* refuseLonger(metadata.duration ?? 0, settings.maxDurationSeconds)
          // The job directory was just made, so a failed write is a broken deployment.
          yield* files.writeFileString(snapshot, JSON.stringify(info), { mode: 0o600 }).pipe(Effect.orDie)
          yield* log("metadata", "ok", { bytes: raw.length })

          yield* onStep("Downloading")
          yield* run(
            "yt-dlp",
            "download",
            ytDlpArgs.download(snapshot, output, settings.maxVideoBytes),
            settings.timeouts.download
          )
          // `yt-dlp` exits with 0 and writes nothing when the file is over `--max-filesize`.
          const downloaded = (yield* names(directory)).find(
            (name) => name.startsWith("source.") && !/\.(?:json|vtt|part|ytdl)$/u.test(name)
          )
          const media = yield* required(Option.fromUndefinedOr(downloaded), "tooLarge")
          const mediaPath = `${directory}/${media}`
          const size = yield* files.stat(mediaPath).pipe(
            Effect.map((info) => Number(info.size)),
            Effect.orDie // It was just listed.
          )
          yield* refuseWhen(size > settings.maxVideoBytes, "tooLarge")
          const demuxer = yield* required(demuxerFor(media), "unsupportedSource")
          yield* log("download", "ok", { bytes: size })

          // Captions and comments are optional: what could be fetched is read, and the import goes on.
          yield* run("yt-dlp", "captions", ytDlpArgs.captions(snapshot, output), settings.timeouts.captions).pipe(
            Effect.ignore
          )
          const captions: string[] = []
          const transcripts: string[] = []
          const subtitleFiles = (yield* names(directory)).filter((name) => name.endsWith(".vtt"))
          for (const name of subtitleFiles.slice(0, maxSubtitleFiles)) {
            const content = yield* readBounded(`${directory}/${name}`, maxSubtitleBytes)
            const spoken = vttText(new TextDecoder().decode(Option.getOrElse(content, () => new Uint8Array())))
            const language = name.split(".").at(-2) ?? ""
            if (spoken !== "") {
              ;(Object.hasOwn(metadata.subtitles ?? {}, language) ? captions : transcripts).push(spoken)
            }
          }
          yield* log("captions", captions.length + transcripts.length > 0 ? "ok" : "unavailable", {
            items: captions.length + transcripts.length
          })

          let comments: readonly AuthorComment[] = []
          if (source._tag === "YouTube") {
            yield* run(
              "yt-dlp",
              "comments",
              ytDlpArgs.comments(url, `${directory}/comments.%(ext)s`),
              settings.timeouts.comments
            ).pipe(Effect.ignore)
            const content = yield* readBounded(`${directory}/comments.info.json`, maxCommentsBytes)
            comments = content.pipe(
              Option.flatMap((bytes) => decodeComments(new TextDecoder().decode(bytes))),
              Option.match({ onNone: () => [], onSome: authorComments })
            )
            yield* log("comments", comments.length > 0 ? "ok" : "unavailable", { items: comments.length })
          }

          const probed = yield* run("ffprobe", "probe", ffprobeArgs(demuxer, mediaPath), settings.timeouts.probe)
          const duration = yield* required(probeDuration(probed), "unsupportedSource")
          yield* refuseLonger(duration, settings.maxDurationSeconds)

          yield* onStep("SamplingFrames")
          const interval = frameInterval(duration)
          yield* run(
            "ffmpeg",
            "frames",
            ffmpegArgs(demuxer, mediaPath, `${directory}/frame-%03d.jpg`, interval),
            settings.timeouts.frames
          )
          const frames: Uint8Array[] = []
          const frameFiles = (yield* names(directory)).filter((name) => /^frame-\d+\.jpg$/u.test(name))
          for (const name of frameFiles.slice(0, maxFrames)) {
            frames.push(...Option.toArray(yield* readBounded(`${directory}/${name}`, maxFrameBytes)))
          }
          yield* refuseWhen(frames.length === 0, "unsupportedSource")
          yield* log("frames", "ok", { items: frames.length })

          const video =
            media.endsWith(".mp4") && size <= settings.nativeVideoBytes
              ? yield* readBounded(mediaPath, settings.nativeVideoBytes)
              : Option.none<Uint8Array>()

          const evidence: VideoEvidence = {
            durationSeconds: duration,
            title: clipText(metadata.title ?? "", 500),
            description: clipText(metadata.description ?? "", 6000),
            captions,
            transcripts,
            comments,
            frames,
            frameIntervalSeconds: interval,
            video
          }
          return evidence
        })

        const collect = (source: VideoSource, onStep: (step: CollectStep) => Effect.Effect<void>) =>
          permits.withPermits(1)(
            Effect.gen(function* () {
              const started = yield* Clock.currentTimeMillis
              return yield* work(source, onStep).pipe(
                Effect.scoped,
                Effect.catchTag("ToolFailed", (error) => {
                  const failure = failureOf(error)
                  const outage = importOutageOf(failure)
                  return (
                    outage === undefined
                      ? Effect.void
                      : Effect.logWarning("import source failed").pipe(
                          Effect.annotateLogs(outageAnnotations(outage.service, outage.cause))
                        )
                  ).pipe(Effect.andThen(reject(failure)))
                }),
                Effect.timeoutOrElse({ duration: settings.timeouts.collect, orElse: () => reject("timedOut") }),
                Effect.onExit((exit) =>
                  Effect.gen(function* () {
                    const finished = yield* Clock.currentTimeMillis
                    yield* Effect.logInfo("video collected").pipe(
                      Effect.annotateLogs({ outcome: exit._tag, durationMs: finished - started })
                    )
                  })
                )
              )
            })
          )

        return VideoCollector.of({ collect })
      })
    )

  /** Settings from Config. Needs `FileSystem` and `ChildProcessSpawner`. */
  static readonly layer = Layer.unwrap(
    Effect.gen(function* () {
      return VideoCollector.layerWith(yield* videoConfig)
    })
  )
}
