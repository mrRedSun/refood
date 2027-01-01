import { Config, Option, Schema } from "effect"

const AbsolutePath = Schema.String.check(Schema.isPattern(/^\//u, { message: "must be an absolute path" }))

const ImageBytes = Schema.NumberFromString.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 1024, maximum: 50 * 1024 * 1024 })
)

const openverseClientId = Config.Redacted("OPENVERSE_CLIENT_ID")
const openverseClientSecret = Config.Redacted("OPENVERSE_CLIENT_SECRET")

/** A registered Openverse client: both its id and its secret, or neither. */
const openverseClient = Config.all({
  clientId: Config.option(openverseClientId),
  clientSecret: Config.option(openverseClientSecret)
}).pipe(
  Config.flatMap(({ clientId, clientSecret }) =>
    Option.isNone(clientId) && Option.isNone(clientSecret)
      ? Config.succeed(Option.none())
      : // Reading both again as required makes the missing one fail by its name.
        Config.map(Config.all({ clientId: openverseClientId, clientSecret: openverseClientSecret }), Option.some)
  )
)

/**
 * The settings of stored images and the dish photo finder, the same for every app that keeps
 * pictures: where they live, the largest one taken in, and what the photo sources are sent.
 */
export const mediaConfig = Config.all({
  root: Config.schema(AbsolutePath, "REFOOD_MEDIA_DIR").pipe(Config.withDefault("/data/media")),
  maxImageBytes: Config.schema(ImageBytes, "MEDIA_MAX_IMAGE_BYTES").pipe(Config.withDefault(10 * 1024 * 1024)),
  /** An operator can add a contact address, as Wikimedia's policy asks. */
  userAgent: Config.NonEmptyString("PHOTO_SEARCH_USER_AGENT").pipe(Config.withDefault("refood-photo-finder/1.0")),
  theMealDbKey: Config.option(Config.Redacted("THEMEALDB_API_KEY")),
  openverse: openverseClient,
  pixabayKey: Config.option(Config.Redacted("PIXABAY_API_KEY"))
})
