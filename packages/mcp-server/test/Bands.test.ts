import { assert, describe, it } from "@effect/vitest"
import { Effect, Result } from "effect"
import sharp from "sharp"
import { trimBands } from "../src/media/Images.ts"

/** A picture of one colour that varies along both edges, as a photo does. */
const photo = (width: number, height: number) => {
  const pixels = Buffer.alloc(width * height * 3)
  for (let at = 0; at < width * height; at += 1) {
    pixels.set([120 + (at % 90), 60 + ((at / width) % 60), 40], at * 3)
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer()
}

/** `inside` set on a plain ground, so far from the left and top. */
const on = (background: string, width: number, height: number, inside: Buffer, left: number, top: number) =>
  sharp({ create: { width, height, channels: 3, background } })
    .composite([{ input: inside, left, top }])
    .jpeg({ quality: 90 })
    .toBuffer()

const sizeAfter = (bytes: Buffer) =>
  Effect.gen(function* () {
    const trimmed = yield* trimBands(bytes)
    const { height, width } = yield* Effect.promise(() => sharp(trimmed).metadata())
    return { width, height, same: trimmed === bytes }
  })

describe("a found photo's bands", () => {
  for (const background of ["white", "black"]) {
    it.effect(`cuts a plain ${background} band away`, () =>
      Effect.gen(function* () {
        const inside = yield* Effect.promise(() => photo(800, 540))
        const bytes = yield* Effect.promise(() => on(background, 800, 600, inside, 0, 60))

        const { height, width } = yield* sizeAfter(bytes)

        assert.strictEqual(width, 800)
        assert.approximately(height, 540, 6)
      })
    )
  }

  it.effect("cuts a frame on every side", () =>
    Effect.gen(function* () {
      const inside = yield* Effect.promise(() => photo(740, 540))
      const bytes = yield* Effect.promise(() => on("white", 800, 600, inside, 30, 30))

      const { height, width } = yield* sizeAfter(bytes)

      assert.approximately(width, 740, 8)
      assert.approximately(height, 540, 8)
    })
  )

  it.effect("leaves a dish on a white or black background as it is", () =>
    Effect.gen(function* () {
      const plate = Buffer.from('<svg width="500" height="500"><circle cx="250" cy="250" r="250" fill="#a33"/></svg>')
      for (const background of ["white", "black"]) {
        const bytes = yield* Effect.promise(() => on(background, 800, 600, plate, 150, 50))
        assert.isTrue((yield* sizeAfter(bytes)).same)
      }
    })
  )

  it.effect("refuses a photo that would lose more than a quarter", () =>
    Effect.gen(function* () {
      const inside = yield* Effect.promise(() => photo(800, 400))
      const bytes = yield* Effect.promise(() => on("white", 800, 600, inside, 0, 200))

      const result = yield* Effect.result(trimBands(bytes))

      assert.isTrue(Result.isFailure(result) && result.failure._tag === "PhotoBordered")
    })
  )
})
