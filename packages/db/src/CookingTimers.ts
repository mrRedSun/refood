import {
  AppPath,
  dueAt,
  MealPrepContent,
  MealPrepId,
  MemberId,
  PrepProgress,
  prepWordsAt,
  TimerEnd,
  timerNoticeLimit,
  type TimerReport,
  TimerSource,
  TimerWords
} from "@refood/domain"
import { Context, DateTime, type Duration, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"

/** A timer that ended, and whom to tell. */
export interface EndedTimer {
  readonly memberId: MemberId
  readonly end: TimerEnd
  readonly dueAt: DateTime.Utc
  readonly words: TimerWords
  /** What tells it from the other timers that ended, for a notice that takes the place of an older one. */
  readonly name: string
  readonly at:
    { readonly _tag: "Page"; readonly path: string } | { readonly _tag: "MealPrep"; readonly mealPrepId: MealPrepId }
}

const BrowserRow = Schema.Struct({
  member_id: MemberId,
  source: TimerSource,
  key: Schema.NonEmptyString,
  ends_at: Schema.DateTimeUtcFromDate,
  due_at: Schema.DateTimeUtcFromDate,
  ...TimerWords.fields,
  path: AppPath
})

const MealPrepRow = Schema.Struct({
  member_id: MemberId,
  meal_prep_id: MealPrepId,
  ends_at: Schema.DateTimeUtcFromDate,
  content: MealPrepContent,
  progress: PrepProgress
})

const decodeBrowserRows = Schema.decodeUnknownEffect(Schema.Array(BrowserRow))
const decodeMealPrepRows = Schema.decodeUnknownEffect(Schema.Array(MealPrepRow))

/** More places than one browser keeps timers in before the purge forgets the old ones. */
const mostSources = 200

/**
 * When cooking timers end, for the notices of it. `report` acts on a session, which names the Member.
 * `takeEnded` is the api's own job over every Household, so it takes no `HouseholdScope`. The ends of
 * a MealPrep's timers are written with its progress, by `MealPrepRepository`.
 */
export class CookingTimerRepository extends Context.Service<
  CookingTimerRepository,
  {
    /**
     * Takes what runs in one place of the session's browser in place of what it said before. A report
     * that is not newer than the last one, or of a session that is over, changes nothing. An end that
     * was told stays told, whatever a report says of it.
     */
    readonly report: (sessionHash: string, report: TimerReport) => Effect.Effect<void>
    /**
     * The timers that ended at least `settled` ago and not too long ago, each given out once, whichever
     * process asks. A timer of a Member who signed out there or left the Household is never among them.
     */
    readonly takeEnded: (settled: Duration.Duration) => Effect.Effect<readonly EndedTimer[]>
  }
>()("@refood/db/CookingTimerRepository") {}

export const CookingTimerRepositoryLive = Layer.effect(
  CookingTimerRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const report = Effect.fn("CookingTimerRepository.report")(
      (sessionHash: string, { revision, sentAt, source, timers }: TimerReport) =>
        sql
          .withTransaction(
            Effect.gen(function* () {
              const now = yield* DateTime.now
              const at = DateTime.toDateUtc(now)
              // Locked, so that a sign-out at the same moment comes before or after.
              const session = yield* sql`
                SELECT 1 FROM member_sessions WHERE token_hash = ${sessionHash} AND expires_at > ${at} FOR KEY SHARE
              `
              if (session.length === 0) return
              // The row stays locked to the end, so two reports of one place take turns.
              const newest = yield* sql`
                INSERT INTO timer_reports AS r (session_hash, source, revision, reported_at)
                SELECT ${sessionHash}, ${source}, ${revision}, ${at}
                WHERE EXISTS (SELECT 1 FROM timer_reports WHERE session_hash = ${sessionHash} AND source = ${source})
                  OR (SELECT count(*) FROM timer_reports WHERE session_hash = ${sessionHash}) < ${mostSources}
                ON CONFLICT (session_hash, source) DO UPDATE SET
                  revision = excluded.revision, reported_at = excluded.reported_at
                WHERE r.revision < excluded.revision
                RETURNING 1
              `
              if (newest.length === 0) return
              const said = JSON.stringify(
                timers.map((timer) => {
                  const due = dueAt(timer, sentAt, now)
                  return {
                    key: timer.key,
                    ends_at: DateTime.formatIso(timer.endsAt),
                    due_at: due === undefined ? null : DateTime.formatIso(due),
                    cue: timer.cue,
                    dish: timer.dish,
                    path: timer.path
                  }
                })
              )
              const rows = sql`
                jsonb_to_recordset(${said}::jsonb)
                  AS said (key text, ends_at timestamptz, due_at timestamptz, cue text, dish text, path text)
              `
              yield* sql`
                DELETE FROM browser_timers t
                WHERE t.session_hash = ${sessionHash} AND t.source = ${source} AND t.told_at IS NULL
                  AND NOT EXISTS (SELECT 1 FROM ${rows} WHERE said.key = t.key AND said.ends_at = t.ends_at)
              `
              yield* sql`
                INSERT INTO browser_timers (session_hash, source, key, ends_at, due_at, cue, dish, path)
                SELECT ${sessionHash}, ${source}, said.key, said.ends_at, said.due_at, said.cue, said.dish, said.path
                FROM ${rows}
                WHERE said.due_at IS NOT NULL
                ON CONFLICT (session_hash, source, key, ends_at) DO NOTHING
              `
            })
          )
          .pipe(Effect.orDie)
    )

    const takeEnded = Effect.fn("CookingTimerRepository.takeEnded")(
      function* (settled: Duration.Duration) {
        const now = yield* DateTime.now
        const at = DateTime.toDateUtc(now)
        const newest = DateTime.toDateUtc(DateTime.subtractDuration(now, settled))
        const oldest = DateTime.toDateUtc(DateTime.subtractDuration(now, timerNoticeLimit))
        // Two processes that reach for one row take turns, and the second finds it told.
        const own = yield* decodeBrowserRows(
          yield* sql`
          UPDATE browser_timers t SET told_at = ${at}
          FROM member_sessions s JOIN members m ON m.id = s.member_id
          WHERE t.told_at IS NULL AND t.due_at <= ${newest} AND t.due_at > ${oldest}
            AND s.token_hash = t.session_hash AND s.expires_at > ${at} AND m.left_at IS NULL
          RETURNING m.id AS member_id, t.source, t.key, t.ends_at, t.due_at, t.cue, t.dish, t.path
        `
        )
        // The release before this one may have paused or ended it, so the progress has the last word.
        const shared = yield* decodeMealPrepRows(
          yield* sql`
          UPDATE meal_prep_timers t SET told_at = ${at}
          FROM meal_preps p
            JOIN meal_prep_revisions v ON v.id = p.current_revision_id
            JOIN members m ON m.household_id = p.household_id
          WHERE t.told_at IS NULL AND t.ends_at <= ${newest} AND t.ends_at > ${oldest}
            AND p.id = t.meal_prep_id AND p.archived_at IS NULL AND p.deleted_at IS NULL AND v.content IS NOT NULL
            AND m.id = t.member_id AND m.left_at IS NULL
            AND EXISTS (
              SELECT 1 FROM jsonb_array_elements(p.progress -> 'timers') clock
              WHERE clock -> 'state' ->> '_tag' = 'Running'
                AND (clock -> 'state' ->> 'endsAt')::timestamptz = t.ends_at
            )
          RETURNING m.id AS member_id, t.meal_prep_id, t.ends_at, v.content, p.progress
        `
        )
        return [
          ...own.map((row): EndedTimer => ({
            memberId: row.member_id,
            end: TimerEnd.cases.Browser.make({ source: row.source, key: row.key, endsAt: row.ends_at }),
            dueAt: row.due_at,
            words: { cue: row.cue, dish: row.dish },
            name: `${row.source}/${row.key}`,
            at: { _tag: "Page", path: row.path }
          })),
          ...shared.flatMap((row) =>
            prepWordsAt(row.content, row.progress, row.ends_at).map(({ step, words }): EndedTimer => ({
              memberId: row.member_id,
              end: TimerEnd.cases.MealPrep.make({ mealPrepId: row.meal_prep_id, endsAt: row.ends_at }),
              dueAt: row.ends_at,
              words,
              name: `meal-prep/${row.meal_prep_id}/${String(step)}`,
              at: { _tag: "MealPrep", mealPrepId: row.meal_prep_id }
            }))
          )
        ]
      },
      // Together or not at all, so that a failure halfway leaves every timer to the next try.
      sql.withTransaction,
      Effect.orDie
    )

    return CookingTimerRepository.of({ report, takeEnded })
  })
)
