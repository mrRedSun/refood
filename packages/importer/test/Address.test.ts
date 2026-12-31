import { assert, describe, it } from "@effect/vitest"
import {
  classifyAddress,
  classifyAddressExcept,
  isDenied,
  parseDeniedRange,
  parseDenyList,
  parseIpv4,
  parseIpv6
} from "../src/Address.ts"
import { checkUrl } from "../src/Url.ts"

const reasonOf = (address: string): string => {
  const verdict = classifyAddress(address)
  return verdict._tag === "Public" ? "public" : verdict.reason
}

describe("parseIpv4", () => {
  it("reads dotted decimal", () => {
    assert.strictEqual(parseIpv4("1.2.3.4"), 0x01020304)
    assert.strictEqual(parseIpv4("255.255.255.255"), 0xffffffff)
  })

  it.each(["1.2.3", "1.2.3.4.5", "256.1.1.1", "01.2.3.4", "1.2.3.-4", "a.b.c.d", "", "1..2.3"])(
    "refuses %s",
    (text) => {
      assert.isUndefined(parseIpv4(text))
    }
  )
})

describe("parseIpv6", () => {
  it("expands :: and reads a dotted tail", () => {
    assert.deepStrictEqual(parseIpv6("::1"), [0, 0, 0, 0, 0, 0, 0, 1])
    assert.deepStrictEqual(parseIpv6("::"), [0, 0, 0, 0, 0, 0, 0, 0])
    assert.deepStrictEqual(parseIpv6("2001:db8::8:1"), [0x2001, 0xdb8, 0, 0, 0, 0, 8, 1])
    assert.deepStrictEqual(parseIpv6("::ffff:10.0.0.1"), [0, 0, 0, 0, 0, 0xffff, 0x0a00, 1])
    assert.deepStrictEqual(parseIpv6("1:2:3:4:5:6:7::"), [1, 2, 3, 4, 5, 6, 7, 0])
    assert.deepStrictEqual(parseIpv6("1:2:3:4:5:6:1.2.3.4"), [1, 2, 3, 4, 5, 6, 0x0102, 0x0304])
  })

  it.each([
    "1::2::3",
    ":1:2:3:4:5:6:7",
    "1:2:3:4:5:6:7",
    "1:2:3:4:5:6:7:8:9",
    "12345::",
    "::g",
    "::1.2.3",
    "1:2:3:4:5:6:7::8"
  ])("refuses %s", (text) => {
    assert.isUndefined(parseIpv6(text))
  })
})

describe("classifyAddress", () => {
  it.each([
    ["93.184.215.14", "public"],
    ["8.8.8.8", "public"],
    ["1.1.1.1", "public"],
    ["2606:4700:4700::1111", "public"],
    ["[2a00:1450:4001:82a::200e]", "public"],
    ["64:ff9b::8.8.8.8", "public"]
  ])("lets %s through", (address, expected) => {
    assert.strictEqual(reasonOf(address), expected)
  })

  it.each([
    ["0.0.0.0", "unspecified"],
    ["0.1.2.3", "unspecified"],
    ["127.0.0.1", "loopback"],
    ["127.255.255.254", "loopback"],
    ["10.0.0.1", "private"],
    ["172.16.0.1", "private"],
    ["172.31.255.255", "private"],
    ["192.168.1.1", "private"],
    ["100.64.0.1", "sharedAddressSpace"],
    ["100.127.255.255", "sharedAddressSpace"],
    ["169.254.169.254", "linkLocal"],
    ["169.254.0.1", "linkLocal"],
    ["192.0.0.170", "reserved"],
    ["192.0.2.1", "documentation"],
    ["198.51.100.7", "documentation"],
    ["203.0.113.9", "documentation"],
    ["198.18.0.1", "reserved"],
    ["192.88.99.1", "reserved"],
    ["224.0.0.251", "multicast"],
    ["239.255.255.250", "multicast"],
    ["240.0.0.1", "reserved"],
    ["255.255.255.255", "reserved"],
    ["::", "unspecified"],
    ["::1", "loopback"],
    ["[::1]", "loopback"],
    ["::ffff:127.0.0.1", "ipv4Mapped"],
    ["::ffff:8.8.8.8", "ipv4Mapped"],
    ["::ffff:7f00:1", "ipv4Mapped"],
    ["::ffff:0:10.0.0.1", "ipv4Mapped"],
    ["::127.0.0.1", "reserved"],
    ["64:ff9b::10.0.0.1", "private"],
    ["64:ff9b::169.254.169.254", "linkLocal"],
    ["64:ff9b:1::1", "reserved"],
    ["100::1", "reserved"],
    ["fc00::1", "uniqueLocal"],
    ["fd12:3456:789a::1", "uniqueLocal"],
    ["fe80::1", "linkLocal"],
    ["febf::1", "linkLocal"],
    ["fec0::1", "private"],
    ["ff02::1", "multicast"],
    ["2001:db8::1", "documentation"],
    ["2001::1", "reserved"],
    ["2001:2::1", "reserved"],
    ["2002:c0a8:101::1", "reserved"],
    ["3fff::1", "documentation"],
    ["4000::1", "reserved"],
    ["fe80::1%eth0", "zoned"],
    ["localhost", "invalid"],
    ["1.2.3", "invalid"],
    ["", "invalid"]
  ])("refuses %s as %s", (address, expected) => {
    assert.strictEqual(reasonOf(address), expected)
  })

  it("does not treat the edge of a private range as inside it", () => {
    assert.strictEqual(reasonOf("172.15.255.255"), "public")
    assert.strictEqual(reasonOf("172.32.0.0"), "public")
    assert.strictEqual(reasonOf("100.63.255.255"), "public")
    assert.strictEqual(reasonOf("100.128.0.0"), "public")
    assert.strictEqual(reasonOf("11.0.0.0"), "public")
    assert.strictEqual(reasonOf("2001:200::1"), "public")
    assert.strictEqual(reasonOf("fbff::1"), "reserved")
  })
})

describe("checkUrl", () => {
  const refusal = (input: string, base?: URL): string => {
    const check = checkUrl(input, base)
    return check._tag === "Accepted" ? "accepted" : check.reason
  }

  it("accepts an https URL with a name and drops its fragment", () => {
    const check = checkUrl("https://recipes.example/borshch?lang=uk#steps")
    assert.strictEqual(check._tag, "Accepted")
    if (check._tag === "Accepted") {
      assert.strictEqual(check.checked.host, "recipes.example")
      assert.isUndefined(check.checked.literal)
      assert.strictEqual(check.checked.url.href, "https://recipes.example/borshch?lang=uk")
    }
  })

  it("accepts a public IP literal and keeps it as the address", () => {
    const check = checkUrl("https://[2606:4700:4700::1111]/")
    assert.strictEqual(check._tag, "Accepted")
    if (check._tag === "Accepted") {
      assert.strictEqual(check.checked.literal, "2606:4700:4700::1111")
    }
  })

  it.each([
    ["http://recipes.example/", "notHttps"],
    ["ftp://recipes.example/", "notHttps"],
    ["file:///etc/passwd", "notHttps"],
    ["javascript:alert(1)", "notHttps"],
    ["https://cook:secret@recipes.example/", "credentials"],
    ["https://recipes.example:8443/", "port"],
    ["not a url", "malformed"],
    ["https://127.0.0.1/", "address"],
    ["https://2130706433/", "address"],
    ["https://0x7f.1/", "address"],
    ["https://0177.0.0.1/", "address"],
    ["https://[::1]/", "address"],
    ["https://[::ffff:127.0.0.1]/", "address"],
    ["https://[fd00::1]/", "address"],
    ["https://169.254.169.254/latest/meta-data/", "address"],
    [`https://recipes.example/${"a".repeat(2100)}`, "tooLong"]
  ])("refuses %s as %s", (input, expected) => {
    assert.strictEqual(refusal(input), expected)
  })

  it("checks a relative redirect against the page that sent it", () => {
    assert.strictEqual(refusal("/next", new URL("https://recipes.example/a")), "accepted")
    assert.strictEqual(refusal("http://recipes.example/next", new URL("https://recipes.example/a")), "notHttps")
    assert.strictEqual(refusal("//10.0.0.1/admin", new URL("https://recipes.example/a")), "address")
  })
})

describe("the deny list", () => {
  const denied = parseDenyList(" 93.184.215.14, 93.184.216.0/24 ,, 2606:2800:21f::/48 ") ?? []

  it("reads addresses and CIDR ranges of both families, skipping blank entries", () => {
    assert.deepStrictEqual(parseDenyList(""), [])
    assert.deepStrictEqual(parseDeniedRange("93.184.215.14"), { family: 4, base: 0x5db8d70e, bits: 32 })
    assert.deepStrictEqual(parseDeniedRange("2606:2800:21f::/48"), {
      family: 6,
      groups: [0x2606, 0x2800, 0x21f, 0, 0, 0, 0, 0],
      bits: 48
    })
    assert.strictEqual(denied.length, 3)
  })

  it.each([
    "93.184.215.14/33",
    "2606:2800::/129",
    "93.184.215.0/024",
    "93.184.215.0/",
    "93.184.215.0/24/8",
    "fe80::1%eth0",
    "recipes.example",
    "93.184.215"
  ])("refuses the entry %s, and the whole list with it", (entry) => {
    assert.isUndefined(parseDeniedRange(entry))
    assert.isUndefined(parseDenyList(`93.184.215.14,${entry}`))
  })

  it.each([
    ["93.184.215.14", true],
    ["93.184.215.15", false],
    ["93.184.216.200", true],
    ["2606:2800:21f:cb07:6820:80da:af6b:8b2c", true],
    ["[2606:2800:21f::1]", true],
    ["2606:2800:220::1", false],
    ["64:ff9b::93.184.216.9", true],
    ["64:ff9b::93.184.217.9", false]
  ] as const)("covers %s: %s", (address, expected) => {
    assert.strictEqual(isDenied(address, denied), expected)
  })

  it("refuses a listed public address as self, and leaves other verdicts alone", () => {
    const reason = (address: string) => {
      const verdict = classifyAddressExcept(address, denied)
      return verdict._tag === "Public" ? "public" : verdict.reason
    }
    assert.strictEqual(reason("93.184.216.1"), "self")
    assert.strictEqual(reason("2606:2800:21f::7"), "self")
    assert.strictEqual(reason("93.184.217.1"), "public")
    assert.strictEqual(reason("10.0.0.1"), "private")
    assert.strictEqual(reason("93.184.216.1"), reason("64:ff9b::93.184.216.1"))
    assert.strictEqual(classifyAddressExcept("93.184.216.1", [])._tag, "Public")
  })
})
