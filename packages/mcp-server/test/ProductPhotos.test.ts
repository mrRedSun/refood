import { assert, describe, it } from "@effect/vitest"
import { type FetchLimits, FetchFailed, GuardedFetch } from "@refood/importer"
import { Effect, Option } from "effect"
import sharp from "sharp"
import { productPhoto } from "../src/index.ts"

const picture = Effect.promise(() =>
  sharp({ create: { width: 900, height: 900, channels: 3, background: "#c33" } })
    .png()
    .toBuffer()
)

/** A fetcher that answers every address with `body`, or fails without one, and notes what it was asked. */
const fetcher = (asked: { address: string; limits: FetchLimits }[], body: Option.Option<Uint8Array>) =>
  GuardedFetch.of({
    get: (address, limits) => {
      asked.push({ address, limits })
      return Option.match(body, {
        onNone: () => Effect.fail(new FetchFailed({ reason: "status", status: 404 })),
        onSome: (bytes) =>
          Effect.succeed({ body: bytes, contentType: "image/png", url: new URL(address), charset: undefined })
      })
    }
  })

describe("a product's photo", () => {
  it.effect("is fetched from Silpo's host alone and served as a small WebP", () =>
    Effect.gen(function* () {
      const asked: { address: string; limits: FetchLimits }[] = []
      const served = yield* productPhoto("https://images.silpo.ua/products/tea.png").pipe(
        Effect.provideService(GuardedFetch, fetcher(asked, Option.some(yield* picture)))
      )

      const meta = yield* Effect.promise(() => sharp(Option.getOrThrow(served)).metadata())
      assert.strictEqual(meta.format, "webp")
      assert.isBelow(meta.width, 900)
      assert.deepStrictEqual([...(asked[0]?.limits.hosts ?? [])], ["images.silpo.ua"])
    })
  )

  it.effect.each([
    "http://images.silpo.ua/tea.png",
    "https://evil.example/tea.png",
    "https://silpo.ua.evil.example/tea.png",
    "https://evilsilpo.ua/tea.png",
    "tea.png"
  ])("is never asked for at %s", (address) =>
    Effect.gen(function* () {
      const asked: { address: string; limits: FetchLimits }[] = []
      const served = yield* productPhoto(address).pipe(
        Effect.provideService(GuardedFetch, fetcher(asked, Option.none()))
      )

      assert.isTrue(Option.isNone(served))
      assert.deepStrictEqual(asked, [])
    })
  )

  it.effect("is none when Silpo does not give it, or gives no picture", () =>
    Effect.gen(function* () {
      const from = (body: Option.Option<Uint8Array>) =>
        productPhoto("https://silpo.ua/tea.png").pipe(Effect.provideService(GuardedFetch, fetcher([], body)))

      assert.isTrue(Option.isNone(yield* from(Option.none())))
      assert.isTrue(Option.isNone(yield* from(Option.some(new TextEncoder().encode("<html>")))))
    })
  )
})
