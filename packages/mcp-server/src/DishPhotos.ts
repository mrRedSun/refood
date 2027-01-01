import { HouseholdScope, makeMediaRepository, type PhotoLookup, PhotoLookupStore } from "@refood/db"
import {
  type ChatViewer,
  type Dish,
  DishPhotos,
  imageSourceOf,
  MediaId,
  nextTry,
  type PhotoCandidate,
  type PhotoRef,
  PhotoTarget,
  type RecipeImage,
  triesUsedUp,
  unusedFirst
} from "@refood/domain"
import { PhotoSearch, type PhotoUse } from "@refood/importer"
import { Clock, Data, DateTime, Duration, Effect, Layer, Option, Ref, Schedule } from "effect"
import { SqlClient } from "effect/sql"
import { randomUUID } from "node:crypto"
import { trimBands } from "./media/Images.ts"
import { MediaSettings, MediaStore } from "./media/MediaStore.ts"

type Stored<Image> = Image extends RecipeImage ? Omit<Image, "mediaId"> : never

/** The credit of a photo a source vouches for, before it has a stored file. */
export const foundAttribution = (ref: PhotoRef, credit: PhotoCandidate["credit"]): Stored<RecipeImage> => {
  const source = imageSourceOf(ref)
  switch (credit.license) {
    case "CC0":
    case "PD":
      return { source, license: credit.license, sourceUrl: Option.some(credit.sourceUrl), author: credit.author }
    case "CC-BY":
    case "CC-BY-SA":
    case "Pixabay":
      return { source, license: credit.license, sourceUrl: credit.sourceUrl, author: credit.author }
  }
}

/** How many fitting photos one try downloads at most. */
const downloadsAtMost = 3

/** How long one try at a photo takes at most. */
const lookupTimeout = "20 seconds"

/** How long a chosen photo counts as taken, by when the card or Recipe that got it shows it. */
const claimedFor = Duration.minutes(1)

/** Who a photo was chosen for, and until when that counts. */
interface Claim {
  readonly target: string
  readonly until: number
}

const targetKey = (target: PhotoTarget): string =>
  PhotoTarget.match(target, {
    Card: ({ cardId }) => `card:${cardId}`,
    Recipe: ({ recipeId }) => `recipe:${recipeId}`
  })

/** How long a try is left to whoever took it, before another process takes it up. */
const lease = Duration.minutes(5)

/** How long a Recipe that got no photo waits before it is looked for again. */
const restsFor = Duration.days(1)

/** How often the lookups that are due are looked at. */
const retriesEvery = "30 seconds"

/** What one try at a photo came to. `Busy` is the only one worth repeating. */
type Attempt = Data.TaggedEnum<{
  Found: { readonly image: RecipeImage }
  Nothing: object
  Busy: { readonly wait: Duration.Duration }
}>
const Attempt = Data.taggedEnum<Attempt>()

/**
 * One try at a photo of a dish: the search, and the first fitting file that downloads, decodes and
 * is not mostly border, kept for the Household with its credit. A photo another card of the thread
 * or another Recipe shows is tried after the others.
 */
const makeAttempt = Effect.gen(function* () {
  const photos = yield* PhotoSearch
  const store = yield* MediaStore
  const { maxImageBytes } = yield* MediaSettings
  const sql = yield* SqlClient.SqlClient
  const lookups = yield* PhotoLookupStore
  /** Photos chosen a moment ago, which dishes looked up at the same time do not see as shown yet. */
  const claims = yield* Ref.make<ReadonlyMap<string, Claim>>(new Map())

  /** The files to try, in order, claiming the first for `target`. */
  const choose = (viewer: ChatViewer, target: PhotoTarget, fitting: readonly PhotoCandidate[]) =>
    Effect.gen(function* () {
      // Looking alike is better than no photo, so without the list the order is the search's own.
      const shown = yield* lookups
        .shownPhotos(viewer, target)
        .pipe(
          Effect.catchDefect(() =>
            Effect.as(Effect.logWarning("The photos already shown were not read"), new Set<string>())
          )
        )
      const now = yield* Clock.currentTimeMillis
      const own = targetKey(target)
      const keyOf = ({ credit }: PhotoCandidate) => `${viewer.householdId}\n${credit.sourceUrl}`
      return yield* Ref.modify(claims, (held) => {
        const live = new Map([...held].filter(([, claim]) => claim.until > now))
        const taken = new Set(shown)
        for (const candidate of fitting) {
          const claim = live.get(keyOf(candidate))
          if (claim !== undefined && claim.target !== own) {
            taken.add(candidate.credit.sourceUrl)
          }
        }
        const ordered = unusedFirst(fitting, taken)
        const [first] = ordered
        if (first !== undefined) {
          live.set(keyOf(first), { target: own, until: now + Duration.toMillis(claimedFor) })
        }
        return [ordered, live]
      })
    })

  const keep = (viewer: ChatViewer, candidate: PhotoCandidate) =>
    Effect.gen(function* () {
      const bytes = yield* trimBands(yield* photos.download(candidate, maxImageBytes))
      const mediaId = MediaId.make(randomUUID())
      const records = yield* makeMediaRepository.pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(HouseholdScope, viewer)
      )
      const size = yield* store.save(viewer.householdId, mediaId, bytes)
      yield* records.add(mediaId, size)
      const image: RecipeImage = { mediaId, ...foundAttribution(candidate.ref, candidate.credit) }
      return image
    })

  /** Never fails: whatever goes wrong is a lookup to repeat, or nothing to be had. */
  return (viewer: ChatViewer, dish: Dish, use: PhotoUse, target: PhotoTarget): Effect.Effect<Attempt> =>
    photos.find(dish, use).pipe(
      Effect.flatMap(({ fitting, retryAfter, unavailable }) =>
        Effect.map(choose(viewer, target, fitting), (ordered) => ({ ordered, retryAfter, unavailable }))
      ),
      Effect.flatMap(({ ordered, retryAfter, unavailable }) => {
        const none = unavailable.length === 0 ? Attempt.Nothing() : Attempt.Busy({ wait: retryAfter })
        const [first, ...others] = ordered.slice(0, downloadsAtMost)
        if (first === undefined) {
          return Effect.succeed(none)
        }
        // A file that cannot be fetched, decoded or used gives way to the next fitting one.
        const kept = others.reduce(
          (tried, next) => tried.pipe(Effect.catch(() => keep(viewer, next))),
          keep(viewer, first)
        )
        return kept.pipe(
          Effect.map((image) => Attempt.Found({ image })),
          // A media host that did not answer may do so later. A file that cannot be used will not.
          Effect.catch((error) =>
            Effect.succeed(
              error._tag === "FetchFailed" || error._tag === "FetchTimedOut" ? Attempt.Busy({ wait: retryAfter }) : none
            )
          )
        )
      }),
      Effect.timeoutOrElse({
        duration: lookupTimeout,
        orElse: () => Effect.succeed(Attempt.Busy({ wait: Duration.zero }))
      }),
      // A card without a photo is fine, whatever went wrong. Search terms stay out of the log.
      Effect.catchDefect(() => Effect.as(Effect.logWarning("A dish photo lookup crashed"), Attempt.Nothing()))
    )
})

/**
 * `DishPhotos` over the freely licensed photo sources. Each lookup is written down before it starts,
 * so that one a busy source or a restart cut short is taken up again by `PhotoRetries`.
 */
export const DishPhotosLive = Layer.effect(
  DishPhotos,
  Effect.gen(function* () {
    const attempt = yield* makeAttempt
    const lookups = yield* PhotoLookupStore

    /** Without its record a lookup is only tried once, which is better than no photo at all. */
    const unrecorded = <A>(fallback: A) =>
      Effect.catchDefect(() => Effect.as(Effect.logWarning("A photo lookup was not recorded"), fallback))

    return DishPhotos.of({
      find: Effect.fn("DishPhotos.find")(function* (viewer, dish, target) {
        const now = yield* DateTime.now
        const due = nextTry({ attempts: 0, createdAt: now, now, wait: Duration.zero })
        const id = yield* Option.match(due, {
          onNone: () => Effect.succeed(Option.none<string>()),
          onSome: (first) =>
            lookups.open({ viewer, target, dish, now, due: first }).pipe(unrecorded(Option.none<string>()))
        })
        const result = yield* attempt(viewer, dish, "suggestion", target)
        if (Option.isSome(id)) {
          yield* Attempt.$match(result, {
            Found: () => lookups.settle(id.value),
            // A Recipe that gets nothing is not looked for again that day, however often it is opened.
            Nothing: () =>
              target._tag === "Recipe"
                ? lookups.rest(id.value, DateTime.addDuration(now, restsFor))
                : lookups.settle(id.value),
            Busy: ({ wait }) =>
              Effect.flatMap(DateTime.now, (later) =>
                Option.match(nextTry({ attempts: 0, createdAt: now, now: later, wait }), {
                  onNone: () => lookups.settle(id.value),
                  onSome: (next) => lookups.postpone(id.value, next)
                })
              )
          }).pipe(unrecorded(undefined))
        }
        return result._tag === "Found" ? Option.some(result.image) : Option.none()
      })
    })
  })
)

/**
 * Takes up every lookup that is due, one at a time, and gives its target the photo. Busy sources
 * postpone it with a growing pause until it is given up.
 */
export const retryDuePhotos = Effect.gen(function* () {
  const attempt = yield* makeAttempt
  const lookups = yield* PhotoLookupStore

  const retry = Effect.fnUntraced(function* (lookup: PhotoLookup) {
    // A try that keeps crashing is claimed again and again, so the count is checked here too.
    if (triesUsedUp(lookup.attempts) || !(yield* lookups.wanted(lookup))) {
      return yield* lookups.settle(lookup.id)
    }
    const result = yield* attempt(lookup.viewer, lookup.dish, "retry", lookup.target)
    yield* Attempt.$match(result, {
      Found: ({ image }) => Effect.andThen(lookups.deliver(lookup, image), lookups.settle(lookup.id)),
      Nothing: () => lookups.settle(lookup.id),
      Busy: ({ wait }) =>
        Effect.flatMap(DateTime.now, (now) =>
          Option.match(nextTry({ attempts: lookup.attempts, createdAt: lookup.createdAt, now, wait }), {
            onNone: () => lookups.settle(lookup.id),
            onSome: (due) => lookups.postpone(lookup.id, due)
          })
        )
    })
  })

  const next = Effect.gen(function* () {
    const now = yield* DateTime.now
    const claimed = yield* lookups.claim(now, DateTime.addDuration(now, lease))
    if (Option.isSome(claimed)) {
      yield* retry(claimed.value)
    }
    return Option.isSome(claimed)
  })

  return Effect.asVoid(Effect.repeat(next, { while: (more) => more }))
})

/** Runs `retryDuePhotos` for as long as the process does. One app runs it. */
export const PhotoRetries = Layer.effectDiscard(
  Effect.gen(function* () {
    const run = yield* retryDuePhotos
    yield* run.pipe(
      // A run that fails, as with the database down, leaves its lookups for a later one.
      Effect.catchDefect(() => Effect.logWarning("Retrying dish photos failed")),
      Effect.repeat(Schedule.spaced(retriesEvery)),
      Effect.forkScoped
    )
  })
)
