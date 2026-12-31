// An opt-in check of the media half of the pipeline against a public video, outside `pnpm check`:
//
//   node packages/importer/src/probe.ts <video URL>
//
// It prints counts and sizes only, never the URL or anything read from the video.
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Clock, Data, Effect, Layer, Option } from "effect"
import { VideoCollector, type VideoEvidence } from "./VideoCollector.ts"
import { findVideoSource, type VideoSource } from "./VideoSource.ts"

export class ProbeUsage extends Data.TaggedError("ProbeUsage")<{ readonly usage: string }> {}

const lengthOf = (texts: readonly string[]): number => texts.reduce((total, text) => total + text.length, 0)

/** What one collection is reported as. */
export const metricsOf = (source: VideoSource, evidence: VideoEvidence) => ({
  platform: source._tag === "YouTube" ? "youtube" : "instagram",
  durationSeconds: Math.round(evidence.durationSeconds),
  frames: evidence.frames.length,
  frameBytes: evidence.frames.reduce((total, frame) => total + frame.length, 0),
  nativeVideoBytes: Option.match(evidence.video, { onNone: () => 0, onSome: (video) => video.length }),
  descriptionChars: evidence.description.length,
  captionChars: lengthOf(evidence.captions),
  transcriptChars: lengthOf(evidence.transcripts),
  comments: evidence.comments.length
})

export const probe = (input: string) =>
  Effect.gen(function* () {
    const source = yield* Option.match(findVideoSource(input), {
      onNone: () => Effect.fail(new ProbeUsage({ usage: "probe <YouTube or Instagram video URL>" })),
      onSome: (found) => Effect.succeed(found)
    })
    const collector = yield* VideoCollector
    const started = yield* Clock.currentTimeMillis
    const evidence = yield* collector.collect(source, (step) =>
      Effect.logInfo("probe step").pipe(Effect.annotateLogs({ step }))
    )
    const finished = yield* Clock.currentTimeMillis
    const metrics = { ...metricsOf(source, evidence), elapsedMs: finished - started }
    yield* Effect.logInfo("probe collected").pipe(Effect.annotateLogs(metrics))
    return metrics
  })

if (import.meta.main) {
  probe(process.argv[2] ?? "").pipe(
    Effect.provide(VideoCollector.layer.pipe(Layer.provide(NodeServices.layer))),
    NodeRuntime.runMain
  )
}
