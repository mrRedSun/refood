export { type AddressClass, type AddressRefusal, classifyAddress } from "./Address.ts"
export { commonsFileName } from "./CommonsFile.ts"
export {
  BodyTooLarge,
  DnsResolver,
  type FetchError,
  FetchFailed,
  type FetchLimits,
  FetchRefused,
  FetchTimedOut,
  FetchTooLarge,
  type Fetched,
  GuardedFetch,
  HttpsTransport,
  maxRedirects,
  type PinnedRequest,
  type ResolvedAddress,
  type TransportResponse
} from "./GuardedFetch.ts"
export { commonsLicense, type FoundLicense, openverseLicense } from "./License.ts"
export {
  ForeignMediaHost,
  imageContentTypes,
  imageFetchLimits,
  photoMediaHosts,
  PhotoSearch,
  PhotoSearchSettings,
  type PhotoSearchSettingsShape,
  photoSourceTimeout,
  SourceUnavailable
} from "./PhotoSearch.ts"
export { checkUrl, type CheckedUrl, type UrlCheck, type UrlRefusal } from "./Url.ts"

/** The package name, which the apps check they can reach through the workspace. */
export const packageName = "@refood/importer"
