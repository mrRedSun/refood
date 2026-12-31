/**
 * Classifies an IP address as public, or names why the guarded fetcher refuses it. Pure: no DNS
 * and no Node modules, so every range is covered by plain tests.
 */

/** Why an address is not a public one. */
export type AddressRefusal =
  | "invalid"
  | "unspecified"
  | "loopback"
  | "private"
  | "sharedAddressSpace"
  | "linkLocal"
  | "multicast"
  | "documentation"
  | "reserved"
  | "uniqueLocal"
  | "ipv4Mapped"
  | "zoned"
  /** On the deployment's own deny list (`REFOOD_FETCH_DENY`), such as the host's public address. */
  | "self"

export type AddressClass =
  { readonly _tag: "Public"; readonly family: 4 | 6 } | { readonly _tag: "Refused"; readonly reason: AddressRefusal }

const publicAddress = (family: 4 | 6): AddressClass => ({ _tag: "Public", family })
const refused = (reason: AddressRefusal): AddressClass => ({ _tag: "Refused", reason })

/** A dotted IPv4 address as a 32-bit number, or none when it is not exactly four decimal parts of 0 to 255. */
export const parseIpv4 = (text: string): number | undefined => {
  const parts = text.split(".")
  if (parts.length !== 4) {
    return undefined
  }
  let value = 0
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/u.test(part)) {
      return undefined
    }
    const octet = Number(part)
    if (octet > 255) {
      return undefined
    }
    value = value * 256 + octet
  }
  return value
}

/**
 * An IPv6 address as eight 16-bit groups, or none when it is not one. Accepts `::` once and a
 * dotted IPv4 tail ("::ffff:10.0.0.1"). A zone id ("fe80::1%eth0") is not accepted here; the
 * classifier refuses it before parsing.
 */
export const parseIpv6 = (text: string): readonly number[] | undefined => {
  if (text.length === 0 || text.length > 45) {
    return undefined
  }
  let body = text
  const lastColon = body.lastIndexOf(":")
  if (lastColon !== -1 && body.slice(lastColon + 1).includes(".")) {
    // Write a dotted IPv4 tail as the two groups it stands for.
    const tail = parseIpv4(body.slice(lastColon + 1))
    if (tail === undefined) {
      return undefined
    }
    body = `${body.slice(0, lastColon + 1)}${Math.floor(tail / 65536).toString(16)}:${(tail % 65536).toString(16)}`
  }
  const halves = body.split("::")
  if (halves.length > 2) {
    return undefined
  }
  const groupsOf = (half: string): number[] | undefined => {
    if (half === "") {
      return []
    }
    const groups: number[] = []
    for (const group of half.split(":")) {
      if (!/^[0-9a-f]{1,4}$/iu.test(group)) {
        return undefined
      }
      groups.push(Number.parseInt(group, 16))
    }
    return groups
  }
  const head = groupsOf(halves[0] ?? "")
  const rest = halves.length === 2 ? groupsOf(halves[1] ?? "") : []
  if (head === undefined || rest === undefined) {
    return undefined
  }
  const written = head.length + rest.length
  if (halves.length === 2) {
    return written > 7 ? undefined : [...head, ...Array.from({ length: 8 - written }, () => 0), ...rest]
  }
  return written === 8 ? head : undefined
}

interface Ipv4Range {
  readonly base: number
  readonly bits: number
  readonly reason: AddressRefusal
}

const v4 = (cidr: string, reason: AddressRefusal): Ipv4Range => {
  const [address = "", bits = ""] = cidr.split("/")
  return { base: parseIpv4(address) ?? 0, bits: Number(bits), reason }
}

/** Every IPv4 range that is not publicly routable, from the IANA special-purpose registry. */
const ipv4Refused: readonly Ipv4Range[] = [
  v4("0.0.0.0/8", "unspecified"),
  v4("10.0.0.0/8", "private"),
  v4("100.64.0.0/10", "sharedAddressSpace"),
  v4("127.0.0.0/8", "loopback"),
  v4("169.254.0.0/16", "linkLocal"),
  v4("172.16.0.0/12", "private"),
  v4("192.0.0.0/24", "reserved"),
  v4("192.0.2.0/24", "documentation"),
  v4("192.88.99.0/24", "reserved"),
  v4("192.168.0.0/16", "private"),
  v4("198.18.0.0/15", "reserved"),
  v4("198.51.100.0/24", "documentation"),
  v4("203.0.113.0/24", "documentation"),
  v4("224.0.0.0/4", "multicast"),
  v4("240.0.0.0/4", "reserved")
]

const inIpv4Range = (address: number, range: Pick<Ipv4Range, "base" | "bits">): boolean => {
  const size = 2 ** (32 - range.bits)
  return Math.floor(address / size) === Math.floor(range.base / size)
}

const classifyIpv4Number = (address: number): AddressClass => {
  const range = ipv4Refused.find((candidate) => inIpv4Range(address, candidate))
  return range === undefined ? publicAddress(4) : refused(range.reason)
}

interface Ipv6Range {
  readonly groups: readonly number[]
  readonly bits: number
  readonly reason: AddressRefusal
}

const v6 = (cidr: string, reason: AddressRefusal): Ipv6Range => {
  const [address = "", bits = ""] = cidr.split("/")
  return { groups: parseIpv6(address) ?? [], bits: Number(bits), reason }
}

const inIpv6Range = (groups: readonly number[], range: Pick<Ipv6Range, "groups" | "bits">): boolean => {
  let bits = range.bits
  for (let index = 0; index < 8 && bits > 0; index += 1) {
    const take = Math.min(16, bits)
    const shift = 16 - take
    if ((groups[index] ?? 0) >> shift !== (range.groups[index] ?? 0) >> shift) {
      return false
    }
    bits -= take
  }
  return true
}

/** IPv6 ranges inside global unicast (2000::/3) that are still not public. */
const ipv6Refused: readonly Ipv6Range[] = [
  v6("2001::/23", "reserved"),
  v6("2001:db8::/32", "documentation"),
  v6("2002::/16", "reserved"),
  v6("3fff::/20", "documentation")
]

const nat64 = v6("64:ff9b::/96", "reserved")

const embeddedIpv4 = (groups: readonly number[]): number => (groups[6] ?? 0) * 65536 + (groups[7] ?? 0)

const classifyIpv6Groups = (groups: readonly number[]): AddressClass => {
  const first = groups[0] ?? 0
  const upperZero = groups.slice(0, 5).every((group) => group === 0)
  if (groups.every((group) => group === 0)) {
    return refused("unspecified")
  }
  if (upperZero && groups[5] === 0 && groups[6] === 0 && groups[7] === 1) {
    return refused("loopback")
  }
  // ::ffff:a.b.c.d (mapped) and ::ffff:0:a.b.c.d (translated) reach IPv4 through the host's own
  // stack, and no public site publishes them, so every such form is refused whatever it embeds.
  if (upperZero && groups[5] === 0xffff) {
    return refused("ipv4Mapped")
  }
  if (groups.slice(0, 4).every((group) => group === 0) && groups[4] === 0xffff && groups[5] === 0) {
    return refused("ipv4Mapped")
  }
  // ::a.b.c.d, the deprecated IPv4-compatible form, and the rest of ::/8.
  if (first === 0) {
    return refused("reserved")
  }
  // The well-known NAT64 prefix stands for the IPv4 address it embeds.
  if (inIpv6Range(groups, nat64)) {
    const inner = classifyIpv4Number(embeddedIpv4(groups))
    return inner._tag === "Public" ? publicAddress(6) : inner
  }
  if ((first & 0xfe00) === 0xfc00) {
    return refused("uniqueLocal")
  }
  if ((first & 0xffc0) === 0xfe80) {
    return refused("linkLocal")
  }
  if ((first & 0xffc0) === 0xfec0) {
    return refused("private")
  }
  if ((first & 0xff00) === 0xff00) {
    return refused("multicast")
  }
  if ((first & 0xe000) !== 0x2000) {
    return refused("reserved")
  }
  const range = ipv6Refused.find((candidate) => inIpv6Range(groups, candidate))
  return range === undefined ? publicAddress(6) : refused(range.reason)
}

/**
 * Whether the guarded fetcher may connect to an address. Only public unicast addresses pass:
 * loopback, private, shared (CGNAT), link-local (with the cloud metadata service), multicast,
 * documentation, reserved, unique-local and every IPv4-mapped form are refused. Accepts an IPv6
 * address with or without brackets; one with a zone id is refused.
 */
export const classifyAddress = (text: string): AddressClass => {
  const address = text.startsWith("[") && text.endsWith("]") ? text.slice(1, -1) : text
  if (address.includes("%")) {
    return refused("zoned")
  }
  const ipv4 = parseIpv4(address)
  if (ipv4 !== undefined) {
    return classifyIpv4Number(ipv4)
  }
  const groups = address.includes(":") ? parseIpv6(address) : undefined
  return groups === undefined ? refused("invalid") : classifyIpv6Groups(groups)
}

// ---------------------------------------------------------------------------------------------
// The deployment's own deny list: public addresses that still lead back to the host.
// ---------------------------------------------------------------------------------------------

/** One address or range the deployment refuses as its own. */
export type DeniedRange =
  | { readonly family: 4; readonly base: number; readonly bits: number }
  | { readonly family: 6; readonly groups: readonly number[]; readonly bits: number }

const prefixLength = (text: string | undefined, max: number): number | undefined => {
  if (text === undefined) {
    return max
  }
  if (!/^(0|[1-9][0-9]{0,2})$/u.test(text)) {
    return undefined
  }
  const bits = Number(text)
  return bits > max ? undefined : bits
}

/**
 * One deny-list entry: an IPv4 or IPv6 address, alone or with a prefix length ("203.0.113.7",
 * "2001:db8:5::/48"). A range covers every address that shares its first `bits` bits, so host bits
 * after the prefix are ignored. None when the entry is neither.
 */
export const parseDeniedRange = (text: string): DeniedRange | undefined => {
  const [address = "", bitsText, ...rest] = text.trim().split("/")
  if (rest.length > 0) {
    return undefined
  }
  const ipv4 = parseIpv4(address)
  if (ipv4 !== undefined) {
    const bits = prefixLength(bitsText, 32)
    return bits === undefined ? undefined : { family: 4, base: ipv4, bits }
  }
  const groups = address.includes(":") && !address.includes("%") ? parseIpv6(address) : undefined
  const bits = prefixLength(bitsText, 128)
  return groups === undefined || bits === undefined ? undefined : { family: 6, groups, bits }
}

/**
 * A comma-separated deny list, as `REFOOD_FETCH_DENY` holds it. Blank entries are skipped; none
 * when any other entry is not an address or range, so a typo fails at start-up instead of
 * leaving the host reachable.
 */
export const parseDenyList = (text: string): readonly DeniedRange[] | undefined => {
  const ranges: DeniedRange[] = []
  for (const entry of text.split(",")) {
    if (entry.trim() === "") {
      continue
    }
    const range = parseDeniedRange(entry)
    if (range === undefined) {
      return undefined
    }
    ranges.push(range)
  }
  return ranges
}

/**
 * Whether a deny list covers an address. An IPv4 entry also covers the NAT64 form
 * (`64:ff9b::a.b.c.d`) of the addresses it holds, since the classifier judges that form by the IPv4
 * address it embeds.
 */
export const isDenied = (text: string, denied: readonly DeniedRange[]): boolean => {
  const address = text.startsWith("[") && text.endsWith("]") ? text.slice(1, -1) : text
  const ipv4 = parseIpv4(address)
  const groups = ipv4 === undefined && address.includes(":") && !address.includes("%") ? parseIpv6(address) : undefined
  const asIpv4 = ipv4 ?? (groups !== undefined && inIpv6Range(groups, nat64) ? embeddedIpv4(groups) : undefined)
  return denied.some((range) =>
    range.family === 4
      ? asIpv4 !== undefined && inIpv4Range(asIpv4, range)
      : groups !== undefined && inIpv6Range(groups, range)
  )
}

/** `classifyAddress`, with a public address on the deny list refused as `self`. */
export const classifyAddressExcept = (text: string, denied: readonly DeniedRange[]): AddressClass => {
  const verdict = classifyAddress(text)
  return verdict._tag === "Public" && isDenied(text, denied) ? refused("self") : verdict
}
