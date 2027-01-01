import { ModelProviderSettings } from "@refood/agent"
import { causeOfStatus, ServiceCause, type ServiceName, userAgent } from "@refood/domain"
import { whenSilpoConfigured } from "@refood/mcp-server"
import { probeSilpo, SILPO_MCP_URL } from "@refood/silpo"
import { Config, Context, Effect, Layer, Option, Redacted } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { ApiSettings } from "../Settings.ts"

// One cheap question to each service that answers without a Member and without spending anything,
// so that a refusal of refood is seen before a Member meets it. The photo sources have none: their
// allowances are small, and real searches say enough.

export interface Probe {
  readonly service: ServiceName
  /** Why the service did not answer it; none when it did. */
  readonly ask: Effect.Effect<Option.Option<ServiceCause>>
}

export class Probes extends Context.Service<Probes, readonly Probe[]>()("@refood/api/Probes") {}

const silent = ServiceCause.cases.Silent.make({})

/** Whether one GET is answered. `absent` statuses are of an address a service need not have. */
const get = (
  http: HttpClient.HttpClient,
  request: HttpClientRequest.HttpClientRequest,
  absent: readonly number[] = []
) =>
  http.execute(HttpClientRequest.setHeader(request, "user-agent", userAgent)).pipe(
    Effect.map(({ status }) =>
      (status >= 200 && status < 300) || absent.includes(status)
        ? Option.none<ServiceCause>()
        : Option.some(causeOfStatus(status))
    ),
    Effect.timeout("5 seconds"),
    Effect.orElseSucceed(() => Option.some<ServiceCause>(silent))
  )

const silpoProbe = whenSilpoConfigured(
  Layer.effect(
    Probes,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient
      const mcpUrl = yield* Config.URL("SILPO_MCP_URL").pipe(Config.withDefault(new URL(SILPO_MCP_URL)))
      return [{ service: "silpo", ask: probeSilpo(http, mcpUrl.href) } satisfies Probe]
    })
  ),
  Layer.succeed(Probes, [])
)

/**
 * The probes of Silpo, where it is configured, the model and the sign-in provider. `silpoHttp`
 * reaches Silpo; the `HttpClient` required reaches the other two.
 */
export const probesWith = (silpoHttp: Layer.Layer<HttpClient.HttpClient>) =>
  Layer.effect(
    Probes,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient
      const { primary } = yield* ModelProviderSettings
      const { issuer } = (yield* ApiSettings).oidc
      const silpo = yield* Probes
      return [
        ...silpo,
        {
          service: "model",
          // Lists the models, which checks the key and costs no tokens.
          ask: get(
            http,
            HttpClientRequest.get(`${primary.baseUrl}/models`).pipe(
              HttpClientRequest.bearerToken(Redacted.value(primary.apiKey))
            ),
            [404, 405]
          )
        },
        { service: "signIn", ask: get(http, HttpClientRequest.get(`${issuer}/.well-known/openid-configuration`)) }
      ] satisfies readonly Probe[]
    })
  ).pipe(Layer.provide(silpoProbe.pipe(Layer.provide(silpoHttp))))
