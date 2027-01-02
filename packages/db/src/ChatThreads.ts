import {
  AgentCheckpointId,
  ChatCard,
  ChatCardId,
  ChatMessage,
  ChatMessageId,
  ChatMessageRepeated,
  ChatPhotoId,
  ChatPhotoNotFound,
  ChatStoreUnavailable,
  ChatThread,
  ChatThreadId,
  ChatThreadNotFound,
  ChatThreadStore,
  type ChatViewer,
  type MessageChange,
  clipText,
  HouseholdId,
  MemberId,
  type ProposedAction,
  RecipeId,
  ToolCard
} from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { attachSavedPhoto } from "./Suggestions.ts"

const ThreadRow = Schema.Struct({
  id: ChatThreadId,
  member_id: MemberId,
  household_id: HouseholdId,
  title: Schema.NullOr(Schema.String),
  shared_with_household: Schema.Boolean,
  created_at: Schema.DateTimeUtcFromDate
})

const MessageRow = Schema.Struct({
  message_id: Schema.NullOr(ChatMessageId),
  position: Schema.Int,
  author: Schema.Literals(["member", "agent"]),
  text: Schema.String,
  at: Schema.DateTimeUtcFromDate,
  holds_imported: Schema.Boolean,
  checkpoint_id: Schema.NullOr(AgentCheckpointId)
})

const toThread = (row: typeof ThreadRow.Type): ChatThread => ({
  id: row.id,
  memberId: row.member_id,
  householdId: row.household_id,
  title: Option.filter(Option.fromNullOr(row.title), (text) => text.length > 0),
  sharedWithHousehold: row.shared_with_household,
  createdAt: row.created_at
})

const CardRow = Schema.Struct({
  id: ChatCardId,
  position: Schema.Int,
  card: ToolCard,
  /** The live Recipe a suggestion was saved as. */
  saved: Schema.NullOr(RecipeId),
  /** The checkpoint that undoes that save, while the Recipe is live. */
  saved_checkpoint_id: Schema.NullOr(AgentCheckpointId),
  /** The checkpoint of the call a tapped proposal ran. */
  applied_checkpoint_id: Schema.NullOr(AgentCheckpointId)
})

const toCard = (row: typeof CardRow.Type): ChatCard => ({
  id: row.id,
  card: row.card._tag === "Suggestion" ? { ...row.card, savedAs: Option.fromNullOr(row.saved) } : row.card
})

const PhotoRow = Schema.Struct({ id: ChatPhotoId, position: Schema.Int })

/** What a card changed that Undo names: the save of a suggestion, or a tapped proposal's call. */
const cardChanges = (row: typeof CardRow.Type): readonly MessageChange[] => [
  ...(row.saved === null || row.saved_checkpoint_id === null
    ? []
    : [{ checkpointId: row.saved_checkpoint_id, of: { _tag: "Save", cardId: row.id } } as const]),
  ...(row.applied_checkpoint_id === null
    ? []
    : [{ checkpointId: row.applied_checkpoint_id, of: { _tag: "Applied", cardId: row.id } } as const])
]

const toMessage = (
  row: typeof MessageRow.Type,
  cards: readonly (typeof CardRow.Type)[],
  photos: readonly (typeof PhotoRow.Type)[]
): ChatMessage => {
  const own = cards.filter((card) => card.position === row.position)
  return {
    ...(row.message_id === null ? {} : { id: row.message_id }),
    author: row.author,
    text: row.text,
    at: row.at,
    holdsImported: row.holds_imported,
    photos: photos.filter((photo) => photo.position === row.position).map((photo) => photo.id),
    cards: own.map(toCard),
    changes: [
      ...(row.checkpoint_id === null ? [] : [{ checkpointId: row.checkpoint_id, of: { _tag: "Turn" } } as const]),
      ...own.flatMap(cardChanges)
    ]
  }
}

const encodeCard = Schema.encodeEffect(ToolCard)

const unavailable = (cause: unknown) => new ChatStoreUnavailable({ cause })

/** The first row, or `ChatThreadNotFound` when the viewer may not see or change the thread. */
const firstRow = <A>(rows: readonly A[]) =>
  Effect.fromOption(Option.fromNullishOr(rows[0]), () => new ChatThreadNotFound())

const makeChatStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  const readVisible = Effect.fnUntraced(function* (viewer: ChatViewer, id: ChatThreadId) {
    const rows = yield* sql`
      SELECT id, member_id, household_id, title, shared_with_household, created_at
      FROM chat_threads
      WHERE id = ${id}
        AND household_id = ${viewer.householdId}
        AND deleted_at IS NULL
        AND (member_id = ${viewer.memberId} OR shared_with_household)
    `.pipe(Effect.mapError(unavailable))
    const decoded = yield* Schema.decodeUnknownEffect(ThreadRow)(yield* firstRow(rows)).pipe(Effect.orDie)
    return toThread(decoded)
  })

  const get = Effect.fn("ChatThreadStore.get")((viewer: ChatViewer, id: ChatThreadId) => readVisible(viewer, id))

  const create = Effect.fn("ChatThreadStore.create")(function* (viewer: ChatViewer, thread: ChatThread) {
    if (thread.memberId !== viewer.memberId || thread.householdId !== viewer.householdId) {
      yield* Effect.fail(unavailable("thread owner must match viewer"))
    }
    const title = Option.getOrNull(thread.title)
    yield* sql`
      INSERT INTO chat_threads (id, member_id, household_id, title, shared_with_household, provider_session_id, created_at)
      VALUES (
        ${thread.id},
        ${viewer.memberId},
        ${viewer.householdId},
        ${title},
        ${thread.sharedWithHousehold},
        ${thread.id},
        ${thread.createdAt.epochMilliseconds}::bigint * interval '1 millisecond' + timestamptz 'epoch'
      )
    `.pipe(Effect.mapError(unavailable))
  })

  /** The thread, locked for writing, when the viewer owns it. */
  const lockOwn = (viewer: ChatViewer, id: ChatThreadId) =>
    sql<{ title: string | null }>`
      SELECT title FROM chat_threads
      WHERE id = ${id}
        AND member_id = ${viewer.memberId}
        AND household_id = ${viewer.householdId}
        AND deleted_at IS NULL
      FOR UPDATE
    `.pipe(Effect.flatMap(firstRow))

  /** Stores a card under its id, replacing it, but never another thread's. */
  const putCard = Effect.fnUntraced(function* (
    threadId: ChatThreadId,
    { id, card }: ChatCard,
    position: number | null,
    ordinal: number
  ) {
    const encoded = JSON.stringify(yield* Effect.orDie(encodeCard(card)))
    yield* sql`
      INSERT INTO chat_cards (id, thread_id, position, ordinal, card)
      VALUES (${id}, ${threadId}, ${position}, ${ordinal}, ${encoded}::jsonb)
      ON CONFLICT (id) DO UPDATE
      SET card = CASE
            -- A proposal tapped while its reply was still being written stays applied.
            WHEN chat_cards.card->>'state' = 'applied' THEN chat_cards.card
            WHEN chat_cards.card->>'applied' IS NOT NULL THEN chat_cards.card
            WHEN EXCLUDED.card->>'photo' IS NULL AND chat_cards.card->>'photo' IS NOT NULL
            THEN jsonb_set(EXCLUDED.card, '{photo}', chat_cards.card->'photo')
            ELSE EXCLUDED.card
          END,
          position = coalesce(EXCLUDED.position, chat_cards.position), ordinal = EXCLUDED.ordinal
      WHERE chat_cards.thread_id = EXCLUDED.thread_id
    `
    // A suggestion saved before its photo arrived still gets it.
    if (card._tag === "Suggestion" && Option.isSome(card.photo)) {
      yield* attachSavedPhoto(id, card.photo.value).pipe(Effect.provideService(SqlClient.SqlClient, sql))
    }
  })

  const showCard = Effect.fn("ChatThreadStore.showCard")(function* (
    viewer: ChatViewer,
    id: ChatThreadId,
    card: ChatCard
  ) {
    yield* sql
      .withTransaction(Effect.andThen(lockOwn(viewer, id), putCard(id, card, null, 0)))
      .pipe(Effect.mapError((error) => (error._tag === "ChatThreadNotFound" ? error : unavailable(error))))
  })

  const isStored = (id: ChatThreadId, messageId: ChatMessageId) =>
    Effect.map(
      sql`SELECT 1 FROM chat_messages WHERE thread_id = ${id} AND message_id = ${messageId}`,
      (rows) => rows.length > 0
    )

  const holdsMessage = Effect.fn("ChatThreadRepository.holdsMessage")(function* (
    viewer: ChatViewer,
    id: ChatThreadId,
    messageId: ChatMessageId
  ) {
    yield* readVisible(viewer, id)
    return yield* Effect.mapError(isStored(id, messageId), unavailable)
  })

  const append = Effect.fn("ChatThreadStore.append")(function* (
    viewer: ChatViewer,
    id: ChatThreadId,
    message: ChatMessage
  ) {
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const row = yield* lockOwn(viewer, id)
          const messageId = message.id ?? null
          // The thread is locked, so nothing adds the message between this look and the insert.
          if (messageId !== null && (yield* isStored(id, messageId))) yield* new ChatMessageRepeated()
          // A card's changes are kept with the card, as it is saved or tapped; a message keeps its turn's.
          const checkpoint = message.changes.find((change) => change.of._tag === "Turn")?.checkpointId ?? null
          const inserted = yield* sql<{ position: number }>`
            INSERT INTO chat_messages (thread_id, position, author, text, at, holds_imported, checkpoint_id, message_id)
            VALUES (
              ${id},
              (SELECT coalesce(max(position), -1) + 1 FROM chat_messages WHERE thread_id = ${id}),
              ${message.author},
              ${message.text},
              ${message.at.epochMilliseconds}::bigint * interval '1 millisecond' + timestamptz 'epoch',
              ${message.holdsImported},
              ${checkpoint},
              ${messageId}
            )
            RETURNING position
          `
          for (const [ordinal, photo] of message.photos.entries()) {
            // Only the Member's own photo that no message has yet; anything else fails the append.
            const taken = yield* sql`
              UPDATE chat_photos SET thread_id = ${id}, position = ${inserted[0]?.position ?? 0}, ordinal = ${ordinal}
              WHERE id = ${photo}
                AND member_id = ${viewer.memberId}
                AND household_id = ${viewer.householdId}
                AND thread_id IS NULL
              RETURNING id
            `
            if (taken.length === 0) {
              yield* new ChatPhotoNotFound()
            }
          }
          for (const [ordinal, card] of message.cards.entries()) {
            yield* putCard(id, card, inserted[0]?.position ?? 0, ordinal)
          }
          if (row.title === null && message.author === "member") {
            const firstLine = message.text.trim().replace(/\s+/gu, " ")
            if (firstLine !== "") {
              const title = clipText(firstLine, 80, { measure: "utf16", ellipsis: "…" })
              yield* sql`UPDATE chat_threads SET title = ${title} WHERE id = ${id}`
            }
          }
        })
      )
      .pipe(
        Effect.mapError((error) =>
          error._tag === "ChatThreadNotFound" ||
          error._tag === "ChatPhotoNotFound" ||
          error._tag === "ChatMessageRepeated"
            ? error
            : unavailable(error)
        )
      )
  })

  const setShared = Effect.fn("ChatThreadStore.setShared")(function* (
    viewer: ChatViewer,
    id: ChatThreadId,
    shared: boolean
  ) {
    const rows = yield* sql`
      UPDATE chat_threads
      SET shared_with_household = ${shared}
      WHERE id = ${id}
        AND member_id = ${viewer.memberId}
        AND household_id = ${viewer.householdId}
        AND deleted_at IS NULL
      RETURNING id, member_id, household_id, title, shared_with_household, created_at
    `.pipe(Effect.mapError(unavailable))
    const decoded = yield* Schema.decodeUnknownEffect(ThreadRow)(yield* firstRow(rows)).pipe(Effect.orDie)
    return toThread(decoded)
  })

  const recent = Effect.fn("ChatThreadStore.recent")(function* (viewer: ChatViewer, id: ChatThreadId, limit: number) {
    yield* readVisible(viewer, id)
    const bounded = Math.min(200, Math.max(0, Math.trunc(limit)))
    const rows = yield* sql`
      SELECT position, message_id, author, text, at, holds_imported, checkpoint_id
      FROM (
        SELECT position, message_id, author, text, at, holds_imported, checkpoint_id
        FROM chat_messages
        WHERE thread_id = ${id}
        ORDER BY position DESC
        LIMIT ${bounded}
      ) recent_messages
      ORDER BY position ASC
    `.pipe(Effect.mapError(unavailable))
    const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(MessageRow))(rows).pipe(Effect.orDie)
    const first = decoded[0]
    if (first === undefined) {
      return []
    }
    const cardRows = yield* sql`
      SELECT c.id, c.position, c.card, r.id AS saved, c.saved_checkpoint_id, c.applied_checkpoint_id
      FROM chat_cards c
      LEFT JOIN recipes r ON r.id = c.saved_recipe_id AND r.deleted_at IS NULL
      WHERE c.thread_id = ${id} AND c.position >= ${first.position}
      ORDER BY c.position, c.ordinal
    `.pipe(Effect.mapError(unavailable))
    const cards = yield* Schema.decodeUnknownEffect(Schema.Array(CardRow))(cardRows).pipe(Effect.orDie)
    const photoRows = yield* sql`
      SELECT id, position FROM chat_photos
      WHERE thread_id = ${id} AND position >= ${first.position}
      ORDER BY position, ordinal
    `.pipe(Effect.mapError(unavailable))
    const photos = yield* Schema.decodeUnknownEffect(Schema.Array(PhotoRow))(photoRows).pipe(Effect.orDie)
    return decoded.map((row) => toMessage(row, cards, photos))
  })

  /** Hides the chat for good; what it held is purged after the undo window, its photos at once. */
  const remove = Effect.fn("ChatThreadRepository.remove")(function* (viewer: ChatViewer, id: ChatThreadId) {
    const rows = yield* sql`
      UPDATE chat_threads
      SET deleted_at = now()
      WHERE id = ${id}
        AND member_id = ${viewer.memberId}
        AND household_id = ${viewer.householdId}
        AND deleted_at IS NULL
      RETURNING id
    `.pipe(Effect.mapError(unavailable))
    yield* firstRow(rows)
  })

  const list = Effect.fn("ChatThreadRepository.list")(function* (viewer: ChatViewer) {
    const rows = yield* sql`
      SELECT id, member_id, household_id, title, shared_with_household, created_at
      FROM chat_threads
      WHERE household_id = ${viewer.householdId}
        AND deleted_at IS NULL
        AND (member_id = ${viewer.memberId} OR shared_with_household)
      ORDER BY created_at DESC, id
      LIMIT 100
    `.pipe(Effect.mapError(unavailable))
    const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(ThreadRow))(rows).pipe(Effect.orDie)
    return decoded.map(toThread)
  })

  const createNew = Effect.fn("ChatThreadRepository.createNew")(function* (viewer: ChatViewer) {
    const rows = yield* sql`
      WITH next_id AS (SELECT gen_random_uuid() AS id)
      INSERT INTO chat_threads (id, member_id, household_id, title, shared_with_household, provider_session_id)
      SELECT id, ${viewer.memberId}, ${viewer.householdId}, NULL, false, id::text FROM next_id
      RETURNING id, member_id, household_id, title, shared_with_household, created_at
    `.pipe(Effect.mapError(unavailable))
    const decoded = yield* Schema.decodeUnknownEffect(ThreadRow)(rows[0]).pipe(Effect.orDie)
    return toThread(decoded)
  })

  const forConversation = Effect.fn("ChatThreadRepository.forConversation")(function* (
    viewer: ChatViewer,
    conversationKey: string
  ) {
    const rows = yield* sql`
      WITH existing AS (
        SELECT id, member_id, household_id, title, shared_with_household, created_at
        FROM chat_threads
        WHERE member_id = ${viewer.memberId}
          AND household_id = ${viewer.householdId}
          AND conversation_key = ${conversationKey}
          AND deleted_at IS NULL
        LIMIT 1
      ),
      next_id AS (SELECT gen_random_uuid() AS id),
      inserted AS (
        INSERT INTO chat_threads (id, member_id, household_id, title, shared_with_household, provider_session_id, conversation_key)
        SELECT id, ${viewer.memberId}, ${viewer.householdId}, NULL, false, id::text, ${conversationKey}
        FROM next_id
        WHERE NOT EXISTS (SELECT 1 FROM existing)
        ON CONFLICT (member_id, conversation_key) WHERE conversation_key IS NOT NULL AND deleted_at IS NULL DO NOTHING
        RETURNING id, member_id, household_id, title, shared_with_household, created_at
      )
      SELECT * FROM existing
      UNION ALL
      SELECT * FROM inserted
      UNION ALL
      SELECT id, member_id, household_id, title, shared_with_household, created_at
      FROM chat_threads
      WHERE member_id = ${viewer.memberId}
        AND household_id = ${viewer.householdId}
        AND conversation_key = ${conversationKey}
        AND deleted_at IS NULL
      LIMIT 1
    `.pipe(Effect.mapError(unavailable))
    const decoded = yield* Schema.decodeUnknownEffect(ThreadRow)(rows[0]).pipe(Effect.orDie)
    return toThread(decoded)
  })

  const resetConversation = Effect.fn("ChatThreadRepository.resetConversation")(function* (
    viewer: ChatViewer,
    conversationKey: string
  ) {
    yield* sql`
      UPDATE chat_threads
      SET deleted_at = now()
      WHERE member_id = ${viewer.memberId}
        AND household_id = ${viewer.householdId}
        AND conversation_key = ${conversationKey}
        AND deleted_at IS NULL
    `.pipe(Effect.mapError(unavailable))
  })

  const ClaimedRow = Schema.Struct({ id: ChatCardId, card: ToolCard })

  /** The waiting proposal cards of the viewer's own threads, as a condition on `chat_cards c`. */
  const waitingOf = (viewer: ChatViewer) => sql`
    c.thread_id = t.id
    AND t.member_id = ${viewer.memberId}
    AND t.household_id = ${viewer.householdId}
    AND t.deleted_at IS NULL
    AND c.card->>'_tag' = 'Proposal'
    AND c.card->>'state' = 'waiting'
  `

  const claimProposal = Effect.fn("ChatThreadStore.claimProposal")(function* (
    viewer: ChatViewer,
    action: ProposedAction,
    cardId: Option.Option<ChatCardId>
  ) {
    const which = Option.match(cardId, {
      onNone: () => sql`c.card->'action' = ${JSON.stringify(action)}::jsonb`,
      // A cart change that a later message's cart change or cart proposal overtook no longer fits.
      onSome: (id) => sql`
        c.id = ${id}
        AND NOT (
          c.card->'action'->>'tool' = 'silpo_sync_cart' AND EXISTS (
            SELECT 1 FROM chat_cards n
            WHERE n.thread_id = c.thread_id AND n.position > c.position
              AND (n.card->>'_tag' = 'CartChange' OR n.card->'action'->>'tool' = 'silpo_sync_cart')
          )
        )
      `
    })
    // The update locks the row, so of two taps at once one finds it no longer waiting.
    const rows = yield* sql`
      UPDATE chat_cards c SET card = jsonb_set(c.card, '{state}', '"applied"')
      FROM chat_threads t
      WHERE ${waitingOf(viewer)} AND ${which}
      RETURNING c.id, c.card
    `.pipe(Effect.mapError(unavailable))
    const claimed = yield* Schema.decodeUnknownEffect(Schema.Array(ClaimedRow))(rows).pipe(Effect.mapError(unavailable))
    const cardIds = claimed.map((row) => row.id)
    return Option.match(cardId, {
      onNone: () => Option.some({ action, cardIds }),
      onSome: () =>
        Option.flatMap(Option.fromUndefinedOr(claimed[0]?.card), (card) =>
          card._tag === "Proposal" ? Option.some({ action: card.action, cardIds }) : Option.none()
        )
    })
  })

  const recordApplied = Effect.fn("ChatThreadStore.recordApplied")(function* (
    viewer: ChatViewer,
    cardIds: readonly ChatCardId[],
    checkpointId: AgentCheckpointId
  ) {
    if (cardIds.length === 0) return
    yield* sql`
      UPDATE chat_cards c SET applied_checkpoint_id = ${checkpointId}
      FROM chat_threads t
      WHERE c.thread_id = t.id AND t.member_id = ${viewer.memberId} AND t.household_id = ${viewer.householdId}
        AND c.id IN ${sql.in([...cardIds])}
    `.pipe(Effect.mapError(unavailable))
  })

  const releaseProposals = Effect.fn("ChatThreadStore.releaseProposals")(function* (
    viewer: ChatViewer,
    cardIds: readonly ChatCardId[]
  ) {
    if (cardIds.length === 0) return
    yield* sql`
      UPDATE chat_cards c SET card = jsonb_set(c.card, '{state}', '"waiting"')
      FROM chat_threads t
      WHERE c.thread_id = t.id AND t.member_id = ${viewer.memberId} AND t.household_id = ${viewer.householdId}
        AND c.id IN ${sql.in([...cardIds])}
    `.pipe(Effect.mapError(unavailable))
  })

  return {
    get,
    create,
    claimProposal,
    recordApplied,
    releaseProposals,
    append,
    holdsMessage,
    showCard,
    setShared,
    recent,
    remove,
    list,
    createNew,
    forConversation,
    resetConversation
  }
})

/**
 * Extended chat thread repository for `apps/api` and `apps/bot`: listing threads, creating new
 * server-side threads, toggling sharing with the updated thread returned, and mapping Telegram
 * chats to persistent threads.
 */
export class ChatThreadRepository extends Context.Service<
  ChatThreadRepository,
  {
    readonly list: (viewer: ChatViewer) => Effect.Effect<readonly ChatThread[], ChatStoreUnavailable>
    readonly createNew: (viewer: ChatViewer) => Effect.Effect<ChatThread, ChatStoreUnavailable>
    readonly get: (
      viewer: ChatViewer,
      id: ChatThreadId
    ) => Effect.Effect<ChatThread, ChatThreadNotFound | ChatStoreUnavailable>
    readonly messages: (
      viewer: ChatViewer,
      id: ChatThreadId,
      limit: number
    ) => Effect.Effect<readonly ChatMessage[], ChatThreadNotFound | ChatStoreUnavailable>
    /** Whether a thread the viewer may read has the message its sender named so. */
    readonly holdsMessage: (
      viewer: ChatViewer,
      id: ChatThreadId,
      messageId: ChatMessageId
    ) => Effect.Effect<boolean, ChatThreadNotFound | ChatStoreUnavailable>
    readonly setShared: (
      viewer: ChatViewer,
      id: ChatThreadId,
      shared: boolean
    ) => Effect.Effect<ChatThread, ChatThreadNotFound | ChatStoreUnavailable>
    /** Deletes the Member's own chat. */
    readonly remove: (
      viewer: ChatViewer,
      id: ChatThreadId
    ) => Effect.Effect<void, ChatThreadNotFound | ChatStoreUnavailable>
    readonly forConversation: (
      viewer: ChatViewer,
      conversationKey: string
    ) => Effect.Effect<ChatThread, ChatStoreUnavailable>
    readonly resetConversation: (
      viewer: ChatViewer,
      conversationKey: string
    ) => Effect.Effect<void, ChatStoreUnavailable>
  }
>()("@refood/db/ChatThreadRepository") {}

/** `ChatThreadStore` port over Postgres (`chat_threads` and `chat_messages`). */
export const ChatThreadStoreLive = Layer.effect(
  ChatThreadStore,
  Effect.map(makeChatStore, (store) =>
    ChatThreadStore.of({
      get: store.get,
      create: store.create,
      append: store.append,
      showCard: store.showCard,
      claimProposal: store.claimProposal,
      recordApplied: store.recordApplied,
      releaseProposals: store.releaseProposals,
      setShared: (viewer, id, shared) => Effect.asVoid(store.setShared(viewer, id, shared)),
      recent: store.recent
    })
  )
)

/** `ChatThreadRepository` over Postgres. */
export const ChatThreadRepositoryLive = Layer.effect(
  ChatThreadRepository,
  Effect.map(makeChatStore, (store) =>
    ChatThreadRepository.of({
      list: store.list,
      createNew: store.createNew,
      get: store.get,
      messages: store.recent,
      holdsMessage: store.holdsMessage,
      setShared: store.setShared,
      remove: store.remove,
      forConversation: store.forConversation,
      resetConversation: store.resetConversation
    })
  )
)
