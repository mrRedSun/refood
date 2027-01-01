import { ChatPhotoId, type ChatThreadId, type ChatViewer } from "@refood/domain"
import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"

/** How long an uploaded photo waits for its message before it is removed. */
export const unsentPhotoHours = 24

const IdRows = Schema.Array(Schema.Struct({ id: ChatPhotoId }))

/**
 * Which chat photos exist, whose they are and which message each belongs to. The files are kept by
 * the app. A photo is its uploader's until it is sent, and then as visible as its thread.
 */
export class ChatPhotoRepository extends Context.Service<
  ChatPhotoRepository,
  {
    /** Records an uploaded photo, unless the Member already has `maxUnsent` waiting for a message. */
    readonly add: (viewer: ChatViewer, id: ChatPhotoId, maxUnsent: number) => Effect.Effect<boolean>
    /** Whether the viewer may load the photo. One they may not see reads as absent. */
    readonly visibleTo: (viewer: ChatViewer, id: ChatPhotoId) => Effect.Effect<boolean>
    /** Removes the records of a thread's photos, and answers which files to delete. */
    readonly removeOfThread: (threadId: ChatThreadId) => Effect.Effect<readonly ChatPhotoId[]>
    /** The same for photos never sent in time and those of deleted threads. */
    readonly expire: Effect.Effect<readonly ChatPhotoId[]>
    /** Every recorded photo. */
    readonly all: Effect.Effect<ReadonlySet<ChatPhotoId>>
  }
>()("@refood/db/ChatPhotoRepository") {
  static readonly layer = Layer.effect(
    ChatPhotoRepository,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const ids = (rows: unknown) =>
        Schema.decodeUnknownEffect(IdRows)(rows).pipe(
          Effect.map((decoded) => decoded.map((row) => row.id)),
          Effect.orDie
        )

      return ChatPhotoRepository.of({
        add: Effect.fn("ChatPhotoRepository.add")(function* (viewer: ChatViewer, id: ChatPhotoId, maxUnsent: number) {
          // The count and the insert are one statement. Uploads at the same moment can pass the
          // limit by a few, which the limit, a guard against filling the disk, can bear.
          const rows = yield* sql`
            INSERT INTO chat_photos (id, household_id, member_id)
            SELECT ${id}, ${viewer.householdId}, ${viewer.memberId}
            WHERE (
              SELECT count(*) FROM chat_photos WHERE member_id = ${viewer.memberId} AND thread_id IS NULL
            ) < ${maxUnsent}
            RETURNING id
          `
          return rows.length > 0
        }, Effect.orDie),
        visibleTo: Effect.fn("ChatPhotoRepository.visibleTo")(function* (viewer: ChatViewer, id: ChatPhotoId) {
          const rows = yield* sql`
            SELECT 1 FROM chat_photos p
            LEFT JOIN chat_threads t ON t.id = p.thread_id
            WHERE p.id = ${id}
              AND p.household_id = ${viewer.householdId}
              AND (
                (p.thread_id IS NULL AND p.member_id = ${viewer.memberId})
                OR (
                  t.household_id = ${viewer.householdId}
                  AND t.deleted_at IS NULL
                  AND (t.member_id = ${viewer.memberId} OR t.shared_with_household)
                )
              )
          `
          return rows.length > 0
        }, Effect.orDie),
        removeOfThread: Effect.fn("ChatPhotoRepository.removeOfThread")(function* (threadId: ChatThreadId) {
          return yield* ids(yield* sql`DELETE FROM chat_photos WHERE thread_id = ${threadId} RETURNING id`)
        }, Effect.orDie),
        expire: sql`
          DELETE FROM chat_photos p
          WHERE (p.thread_id IS NULL AND p.created_at < now() - ${unsentPhotoHours} * interval '1 hour')
            OR EXISTS (SELECT 1 FROM chat_threads t WHERE t.id = p.thread_id AND t.deleted_at IS NOT NULL)
          RETURNING p.id
        `.pipe(Effect.orDie, Effect.flatMap(ids), Effect.withSpan("ChatPhotoRepository.expire")),
        all: sql`SELECT id FROM chat_photos`.pipe(
          Effect.orDie,
          Effect.flatMap(ids),
          Effect.map((found) => new Set(found))
        )
      })
    })
  )
}
