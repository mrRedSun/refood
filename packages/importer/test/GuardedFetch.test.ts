import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import {
  BodyTooLarge,
  DnsResolver,
  FetchFailed,
  GuardedFetch,
  HttpsTransport,
  type PinnedRequest,
  pinnedLookup,
  type ResolvedAddress,
  type TransportResponse
} from "../src/GuardedFetch.ts"

interface Reply {
  readonly status: number
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
}

const encoder = new TextEncoder()

const html = (body: string): Reply => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body })
const redirect = (location: string, status = 302): Reply => ({ status, headers: { location } })

/**
 * A scripted network: names resolve through `dns`, and each request is answered by `reply`. The
 * environment holds only `env`, so the host's own variables never reach a test.
 */
const network = (
  dns: (host: string, attempt: number) => readonly string[],
  reply: (request: PinnedRequest) => Reply | "hang",
  env: Readonly<Record<string, string>> = {}
) => {
  const sent: PinnedRequest[] = []
  const lookups: string[] = []
  const resolver = Layer.succeed(DnsResolver, {
    resolve: (host) =>
      Effect.sync(() => {
        lookups.push(host)
        const attempt = lookups.filter((name) => name === host).length
        return dns(host, attempt).map((address): ResolvedAddress => ({
          address,
          family: address.includes(":") ? 6 : 4
        }))
      }).pipe(
        Effect.flatMap((answers) =>
          answers.length === 0 ? Effect.fail(new FetchFailed({ reason: "dns" })) : Effect.succeed(answers)
        )
      )
  })
  const transport = Layer.succeed(HttpsTransport, {
    send: (request) =>
      Effect.suspend(() => {
        sent.push(request)
        const answer = reply(request)
        if (answer === "hang") {
          return Effect.never
        }
        const body = encoder.encode(answer.body ?? "")
        const response: TransportResponse = {
          status: answer.status,
          header: (name) => answer.headers?.[name],
          readBody: (maxBytes) => (body.length > maxBytes ? Effect.fail(new BodyTooLarge()) : Effect.succeed(body))
        }
        return Effect.succeed(response)
      })
  })
  const config = ConfigProvider.layer(ConfigProvider.fromEnvRecord({ ...env }))
  return { layer: GuardedFetch.layer.pipe(Layer.provide([resolver, transport, config])), sent, lookups }
}

const limits = { timeout: "10 seconds", maxBytes: 1000, contentTypes: ["text/html"] } as const

const publicDns = () => ["93.184.215.14"]

const failureOf = Effect.flip

const getPage = (url: string) =>
  Effect.gen(function* () {
    return yield* (yield* GuardedFetch).get(url, limits)
  })

describe("GuardedFetch", () => {
  it.effect("fetches a public page and connects to the address it checked, with the original host", () => {
    const net = network(publicDns, () => html("<p>Борщ</p>"))
    return Effect.gen(function* () {
      const fetch = yield* GuardedFetch
      const page = yield* fetch.get("https://recipes.example/borshch", limits)
      assert.strictEqual(new TextDecoder().decode(page.body), "<p>Борщ</p>")
      assert.strictEqual(page.contentType, "text/html")
      assert.strictEqual(net.sent.length, 1)
      assert.strictEqual(net.sent[0]?.host, "recipes.example")
      assert.strictEqual(net.sent[0]?.address.address, "93.184.215.14")
      // Some servers answer 406 to a list without a fallback; the body's type is checked all the same.
      assert.strictEqual(net.sent[0]?.headers["accept"], "text/html, */*;q=0.1")
      assert.strictEqual(net.sent[0]?.headers["user-agent"], "refood-importer")
    }).pipe(Effect.provide(net.layer))
  })

  it.effect("names itself as the caller asks", () => {
    const net = network(publicDns, () => html("x"))
    return Effect.gen(function* () {
      yield* (yield* GuardedFetch).get("https://recipes.example/", { ...limits, userAgent: "test-agent" })
      assert.strictEqual(net.sent[0]?.headers["user-agent"], "test-agent")
    }).pipe(Effect.provide(net.layer))
  })

  it.effect("reaches only the hosts the caller allows, refusing a redirect before following it", () => {
    const net = network(publicDns, ({ url }) =>
      url.pathname === "/away" ? redirect("https://elsewhere.example/x") : html("x")
    )
    const hosts = new Set(["recipes.example"])
    return Effect.gen(function* () {
      const fetch = yield* GuardedFetch
      for (const url of ["https://recipes.example/away", "https://elsewhere.example/x"]) {
        const error = yield* failureOf(fetch.get(url, { ...limits, hosts }))
        assert.strictEqual(error._tag, "FetchRefused")
        if (error._tag === "FetchRefused") {
          assert.strictEqual(error.reason, "host")
        }
      }
      assert.deepStrictEqual(
        net.sent.map(({ host }) => host),
        ["recipes.example"]
      )
      assert.deepStrictEqual(net.lookups, ["recipes.example"])
    }).pipe(Effect.provide(net.layer))
  })

  it.effect.each([
    ["http://recipes.example/", "notHttps"],
    ["https://recipes.example:444/", "port"],
    ["https://user:pw@recipes.example/", "credentials"],
    ["https://127.0.0.1/", "address"],
    ["https://[::ffff:10.0.0.1]/", "address"]
  ] as const)("refuses %s before any lookup or connection", ([url, reason]) => {
    const net = network(publicDns, () => html("x"))
    return Effect.gen(function* () {
      const error = yield* failureOf((yield* GuardedFetch).get(url, limits))
      assert.strictEqual(error._tag, "FetchRefused")
      if (error._tag === "FetchRefused") {
        assert.strictEqual(error.reason, reason)
      }
      assert.strictEqual(net.lookups.length, 0)
      assert.strictEqual(net.sent.length, 0)
    }).pipe(Effect.provide(net.layer))
  })

  it.effect.each([
    ["loopback", ["127.0.0.1"]],
    ["private", ["10.1.2.3"]],
    ["link-local metadata service", ["169.254.169.254"]],
    ["IPv4-mapped", ["::ffff:192.168.0.1"]],
    ["unique-local", ["fd00::5"]],
    ["one inward answer among public ones", ["93.184.215.14", "192.168.0.10"]]
  ] as const)("refuses a name that resolves to a %s address", ([, answers]) => {
    const net = network(
      () => answers,
      () => html("x")
    )
    return Effect.gen(function* () {
      const error = yield* failureOf((yield* GuardedFetch).get("https://inside.example/", limits))
      assert.strictEqual(error._tag, "FetchRefused")
      assert.strictEqual(net.sent.length, 0)
    }).pipe(Effect.provide(net.layer))
  })

  describe("with REFOOD_FETCH_DENY set to the host's own addresses", () => {
    const env = { REFOOD_FETCH_DENY: "93.184.216.34, 2606:2800:21f::/48" }
    const self = (dns: (host: string) => readonly string[]) =>
      network(
        dns,
        (request) => (request.host === "recipes.example" ? redirect("https://host.example/") : html("x")),
        env
      )

    it.effect.each([
      ["the listed IPv4 address", ["93.184.216.34"]],
      ["an address in the listed IPv6 range", ["2606:2800:21f::10"]],
      ["the NAT64 form of the listed IPv4 address", ["64:ff9b::93.184.216.34"]]
    ] as const)("refuses a name that resolves to %s as self", ([, answers]) => {
      const net = self(() => answers)
      return Effect.gen(function* () {
        const error = yield* failureOf((yield* GuardedFetch).get("https://host.example/", limits))
        assert.deepStrictEqual(
          [error._tag, error._tag === "FetchRefused" ? error.address : undefined],
          ["FetchRefused", "self"]
        )
        assert.strictEqual(net.sent.length, 0)
      }).pipe(Effect.provide(net.layer))
    })

    it.effect("refuses a listed IP literal and a redirect to a name that resolves to one", () => {
      const net = self((host) => (host === "host.example" ? ["93.184.216.34"] : ["93.184.215.14"]))
      return Effect.gen(function* () {
        const fetch = yield* GuardedFetch
        const literal = yield* failureOf(fetch.get("https://[2606:2800:21f::1]/", limits))
        const redirected = yield* failureOf(fetch.get("https://recipes.example/", limits))
        for (const error of [literal, redirected]) {
          assert.strictEqual(error._tag === "FetchRefused" ? error.address : error._tag, "self")
        }
        assert.deepStrictEqual(
          net.sent.map((request) => request.host),
          ["recipes.example"]
        )
      }).pipe(Effect.provide(net.layer))
    })

    it.effect("still fetches every other public address", () => {
      const net = self(() => ["93.184.215.14"])
      return Effect.gen(function* () {
        const page = yield* (yield* GuardedFetch).get("https://other.example/", limits)
        assert.strictEqual(page.contentType, "text/html")
      }).pipe(Effect.provide(net.layer))
    })

    it.effect("fails to start when an entry is not an address or range", () =>
      Effect.gen(function* () {
        const net = network(publicDns, () => html("x"), { REFOOD_FETCH_DENY: "93.184.216.34, host.example" })
        const error = yield* failureOf(Layer.build(net.layer).pipe(Effect.scoped))
        assert.strictEqual(error._tag, "ConfigError")
      })
    )
  })

  it.effect("resolves once per hop, so a resolver that answers public then private cannot move the connection", () => {
    const net = network(
      (_host, attempt) => (attempt === 1 ? ["93.184.215.14"] : ["127.0.0.1"]),
      () => html("ok")
    )
    return Effect.gen(function* () {
      yield* (yield* GuardedFetch).get("https://rebind.example/", limits)
      assert.deepStrictEqual(net.lookups, ["rebind.example"])
      assert.deepStrictEqual(
        net.sent.map((request) => request.address.address),
        ["93.184.215.14"]
      )
    }).pipe(Effect.provide(net.layer))
  })

  it.effect("checks every redirect again, after resolving its name", () => {
    const net = network(
      (host) => (host === "inside.example" ? ["10.0.0.7"] : ["93.184.215.14"]),
      (request) => (request.host === "recipes.example" ? redirect("https://inside.example/admin") : html("x"))
    )
    return Effect.gen(function* () {
      const error = yield* failureOf((yield* GuardedFetch).get("https://recipes.example/", limits))
      assert.strictEqual(error._tag, "FetchRefused")
      assert.deepStrictEqual(net.lookups, ["recipes.example", "inside.example"])
      assert.strictEqual(net.sent.length, 1)
    }).pipe(Effect.provide(net.layer))
  })

  it.effect.each([
    ["an IP literal", "https://169.254.169.254/latest/meta-data/"],
    ["plain http", "http://recipes.example/next"],
    ["a relative scheme to a private literal", "//192.168.1.1/"],
    ["another port", "https://recipes.example:8080/"]
  ] as const)("refuses a redirect to %s", ([, location]) => {
    const net = network(publicDns, (request) => (request.url.pathname === "/" ? redirect(location, 301) : html("x")))
    return Effect.gen(function* () {
      const error = yield* failureOf((yield* GuardedFetch).get("https://recipes.example/", limits))
      assert.strictEqual(error._tag, "FetchRefused")
      assert.strictEqual(net.sent.length, 1)
    }).pipe(Effect.provide(net.layer))
  })

  it.effect("follows up to five redirects, relative ones included, and refuses the sixth", () => {
    const hops = (count: number) =>
      network(publicDns, (request) => {
        const step = Number(request.url.searchParams.get("n") ?? "0")
        return step < count ? redirect(`/r?n=${String(step + 1)}`, 307) : html("done")
      })
    const five = hops(5)
    const six = hops(6)
    return Effect.gen(function* () {
      const page = yield* getPage("https://recipes.example/r?n=0").pipe(Effect.provide(five.layer))
      assert.strictEqual(page.url.href, "https://recipes.example/r?n=5")
      const error = yield* failureOf(getPage("https://recipes.example/r?n=0").pipe(Effect.provide(six.layer)))
      assert.strictEqual(error._tag, "FetchRefused")
      if (error._tag === "FetchRefused") {
        assert.strictEqual(error.reason, "tooManyRedirects")
      }
      assert.strictEqual(six.sent.length, 6)
    })
  })

  it.effect("refuses a content type it was not asked for", () => {
    const net = network(publicDns, () => ({
      status: 200,
      headers: { "content-type": "image/svg+xml" },
      body: "<svg/>"
    }))
    return Effect.gen(function* () {
      const error = yield* failureOf((yield* GuardedFetch).get("https://recipes.example/", limits))
      assert.strictEqual(error._tag, "FetchRefused")
      if (error._tag === "FetchRefused") {
        assert.strictEqual(error.reason, "contentType")
      }
    }).pipe(Effect.provide(net.layer))
  })

  it.effect.each([["gzip, br"], ["zstd"], ["compress"]] as const)(
    "refuses a %s content encoding as a content type it cannot read",
    ([encoding]) => {
      const net = network(publicDns, () => ({
        status: 200,
        headers: { "content-type": "text/html", "content-encoding": encoding },
        body: "x"
      }))
      return Effect.gen(function* () {
        const error = yield* failureOf((yield* GuardedFetch).get("https://recipes.example/", limits))
        assert.strictEqual(error._tag === "FetchRefused" ? error.reason : error._tag, "contentType")
      }).pipe(Effect.provide(net.layer))
    }
  )

  it.effect.each([["gzip"], ["BR"], ["identity"], [""]] as const)("accepts a %s content encoding", ([encoding]) => {
    const net = network(publicDns, () => ({
      status: 200,
      headers: { "content-type": "text/html", "content-encoding": encoding },
      body: "x"
    }))
    return Effect.gen(function* () {
      const page = yield* (yield* GuardedFetch).get("https://recipes.example/", limits)
      assert.strictEqual(page.contentType, "text/html")
    }).pipe(Effect.provide(net.layer))
  })

  it.effect("refuses a body over the limit, whether declared or delivered", () => {
    const declared = network(publicDns, () => ({
      status: 200,
      headers: { "content-type": "text/html", "content-length": "5000" }
    }))
    const delivered = network(publicDns, () => html("x".repeat(1001)))
    const get = getPage("https://recipes.example/")
    return Effect.gen(function* () {
      assert.strictEqual((yield* failureOf(get.pipe(Effect.provide(declared.layer))))._tag, "FetchTooLarge")
      assert.strictEqual((yield* failureOf(get.pipe(Effect.provide(delivered.layer))))._tag, "FetchTooLarge")
    })
  })

  it.effect("reports an error status as a failed fetch", () => {
    const net = network(publicDns, () => ({ status: 404 }))
    return Effect.gen(function* () {
      const error = yield* failureOf((yield* GuardedFetch).get("https://recipes.example/", limits))
      assert.strictEqual(error._tag, "FetchFailed")
      if (error._tag === "FetchFailed") {
        assert.strictEqual(error.status, 404)
      }
    }).pipe(Effect.provide(net.layer))
  })

  it.effect("gives up when the server never answers", () => {
    const net = network(publicDns, () => "hang")
    return Effect.gen(function* () {
      const fetch = yield* GuardedFetch
      const fiber = yield* Effect.forkChild(Effect.flip(fetch.get("https://recipes.example/", limits)))
      yield* TestClock.adjust("11 seconds")
      assert.strictEqual((yield* Fiber.join(fiber))._tag, "FetchTimedOut")
    }).pipe(Effect.provide(net.layer))
  })
})

describe("pinnedLookup", () => {
  it("answers with the checked address whatever name it is asked about, in both callback forms", () => {
    const lookup = pinnedLookup({ address: "93.184.215.14", family: 4 })
    const single: unknown[] = []
    lookup("anything.example", {}, (error, address, family) => {
      single.push(error, address, family)
    })
    assert.deepStrictEqual(single, [null, "93.184.215.14", 4])
    const all: unknown[] = []
    lookup("anything.example", { all: true }, (error, address) => {
      all.push(error, address)
    })
    assert.deepStrictEqual(all, [null, [{ address: "93.184.215.14", family: 4 }]])
  })
})
