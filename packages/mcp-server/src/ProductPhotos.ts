import { GuardedFetch, imageFetchLimits } from "@refood/importer"
import { Effect, Option } from "effect"
import { toPreview } from "./media/Images.ts"

/** A shop's photo is a few hundred kilobytes; this leaves room for a large original. */
const maxProductPhotoBytes = 5 * 1024 * 1024

/**
 * The host of a photo's address when it is one of Silpo's. The address came in a shop's answer, so
 * it is outside data: nothing else is ever asked.
 */
const silpoHost = (address: string): Option.Option<string> => {
  const url = URL.parse(address)
  if (url?.protocol !== "https:") return Option.none()
  const host = url.hostname
  return host === "silpo.ua" || host.endsWith(".silpo.ua") ? Option.some(host) : Option.none()
}

/**
 * A product's photo as a small WebP of refood's own, which the web app can show under its
 * Content-Security-Policy. None when the address is not Silpo's or the photo cannot be had: the
 * product is then shown without one.
 */
export const productPhoto = (address: string): Effect.Effect<Option.Option<Uint8Array>, never, GuardedFetch> =>
  Option.match(silpoHost(address), {
    onNone: () => Effect.as(Effect.logWarning("A product photo is not at a Silpo address"), Option.none()),
    onSome: (host) =>
      Effect.flatMap(GuardedFetch, (fetcher) =>
        fetcher.get(address, {
          ...imageFetchLimits(maxProductPhotoBytes),
          timeout: "10 seconds",
          hosts: new Set([host])
        })
      ).pipe(
        Effect.flatMap(({ body }) => toPreview(body)),
        Effect.map(Option.some),
        Effect.catch((error) =>
          Effect.logWarning("A product photo was not served").pipe(
            Effect.annotateLogs({ errorTag: error._tag }),
            Effect.as(Option.none())
          )
        )
      )
  })
