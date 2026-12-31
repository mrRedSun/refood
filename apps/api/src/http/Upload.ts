import { ImageTooLarge } from "@refood/domain"
import { Effect, Stream } from "effect"

/** Reads an uploaded body, stopping as soon as it passes the limit. */
export const readUpload = <E>(body: Stream.Stream<Uint8Array, E>, maxBytes: number) =>
  body.pipe(
    Stream.mapError((cause) => ({ _tag: "UploadInterrupted" as const, cause })),
    Stream.runFoldEffect(
      () => ({ size: 0, chunks: new Array<Uint8Array>() }),
      (read, chunk) => {
        const size = read.size + chunk.length
        if (size > maxBytes) {
          return Effect.fail(new ImageTooLarge())
        }
        read.chunks.push(chunk)
        return Effect.succeed({ size, chunks: read.chunks })
      }
    ),
    // A body that breaks off mid-way leaves nobody to answer.
    Effect.catchTag("UploadInterrupted", Effect.die),
    Effect.map((read) => new Uint8Array(Buffer.concat(read.chunks)))
  )
