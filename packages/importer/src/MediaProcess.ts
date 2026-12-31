// Runs one media tool: arguments as an array, a bare environment, bounded output and time, and its
// whole process group killed when the scope closes.
import { Data, type Duration, Effect, Stream } from "effect"
import { ChildProcess, type ChildProcessSpawner } from "effect/process"
import { classifyStderr, type ToolFailureReason } from "./MediaRules.ts"

export type MediaTool = "yt-dlp" | "ffmpeg" | "ffprobe"

/** A tool that did not succeed. It carries no output and no arguments, which hold URLs. */
export class ToolFailed extends Data.TaggedError("ToolFailed")<{
  readonly tool: MediaTool
  readonly reason: ToolFailureReason
}> {}

export interface ToolRun {
  readonly tool: MediaTool
  readonly executable: string
  readonly args: readonly string[]
  /** The job directory: the working directory, and the only HOME and TMPDIR the tool sees. */
  readonly directory: string
  readonly path: string
  readonly timeout: Duration.Input
  readonly maxStdoutBytes: number
}

const maxStderrBytes = 64 * 1024

const concat = (chunks: readonly Uint8Array[]): string => {
  const decoder = new TextDecoder()
  return chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join("") + decoder.decode()
}

/** Returns the tool's stdout when it exits with 0. */
export const runTool = (spawner: ChildProcessSpawner.ChildProcessSpawner["Service"], run: ToolRun) => {
  const failed = (reason: ToolFailureReason) => new ToolFailed({ tool: run.tool, reason })
  const command = ChildProcess.make(run.executable, run.args, {
    cwd: run.directory,
    // Nothing of the app's environment, so no secret reaches a tool that reads untrusted input.
    env: { PATH: run.path, HOME: run.directory, TMPDIR: run.directory, XDG_CACHE_HOME: run.directory, LANG: "C.UTF-8" },
    extendEnv: false,
    stdin: "ignore",
    killSignal: "SIGKILL"
  })
  return Effect.gen(function* () {
    const handle = yield* spawner.spawn(command)
    const stdout = handle.stdout.pipe(
      Stream.mapError(() => failed("failed")),
      Stream.runFoldEffect(
        () => ({ chunks: new Array<Uint8Array>(), bytes: 0 }),
        (kept, chunk) => {
          const bytes = kept.bytes + chunk.length
          return bytes > run.maxStdoutBytes
            ? Effect.fail(failed("outputLimit"))
            : Effect.succeed({ chunks: [...kept.chunks, chunk], bytes })
        }
      )
    )
    // Only the end of stderr is kept, which is where a tool says why it stopped.
    const stderr = Stream.runFold(
      handle.stderr,
      () => "",
      (tail, chunk) => (tail + new TextDecoder().decode(chunk)).slice(-maxStderrBytes)
    )
    const [output, errors, code] = yield* Effect.all([stdout, stderr, handle.exitCode], { concurrency: 3 })
    return yield* code === 0 ? Effect.succeed(concat(output.chunks)) : Effect.fail(failed(classifyStderr(errors)))
  }).pipe(
    Effect.scoped,
    Effect.catchTag("PlatformError", (error) =>
      Effect.fail(failed(error.reason._tag === "NotFound" ? "commandMissing" : "failed"))
    ),
    Effect.timeoutOrElse({ duration: run.timeout, orElse: () => Effect.fail(failed("timedOut")) })
  )
}
