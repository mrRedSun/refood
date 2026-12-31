import {
  type EncryptedSilpoTokens,
  SilpoCartAlreadyShared,
  HouseholdId,
  MemberId,
  type SilpoClientRegistration,
  SilpoClientStore,
  type SilpoConnectionId,
  SilpoConnectionStore,
  SilpoRefreshInterrupted,
  SilpoRefreshLock,
  type StoredSilpoConnection
} from "@refood/domain"
import { Effect, Layer, Option, Redacted, Semaphore } from "effect"
import { SilpoSettings, type SilpoSettingsShape } from "../../src/index.ts"
import { parseTokenKeys } from "../../src/Settings.ts"
import { fakeSilpoHttp, type FakeSilpoState } from "./FakeSilpo.ts"
import { TEST_ALLOWLIST } from "./TestAllowlist.ts"

// In-memory ports with the semantics packages/db promises, for tests.

export const OKSANA = {
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a01"),
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b01")
}
export const TARAS = {
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a02"),
  householdId: OKSANA.householdId
}
export const MYKOLA = {
  memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a03"),
  householdId: HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2b03")
}

/** Two invented keys; `k2` is current, `k1` an older one that still decrypts. */
export const KEYS = `k2:${Buffer.alloc(32, 2).toString("base64")},k1:${Buffer.alloc(32, 1).toString("base64")}`
export const OLD_KEYS = `k1:${Buffer.alloc(32, 1).toString("base64")}`

export const settingsFor = (
  keys: string,
  overrides: Partial<SilpoSettingsShape> = {}
): Effect.Effect<SilpoSettingsShape> =>
  parseTokenKeys(Redacted.make(keys)).pipe(
    Effect.orDie,
    Effect.map((parsed) => ({
      mcpUrl: "https://mcp.silpo.ua/mcp",
      redirectUri: "https://refood.example/silpo/callback",
      clientMetadataUrl: Option.some("https://refood.example/oauth/silpo-client.json"),
      scope: Option.none(),
      ...parsed,
      toolAllowlist: TEST_ALLOWLIST,
      ...overrides
    }))
  )

export interface FakeStores {
  readonly connections: Map<SilpoConnectionId, StoredSilpoConnection>
  readonly registrations: Map<string, SilpoClientRegistration>
  /** Connections whose refresh was started and never finished. */
  readonly refreshing: Set<SilpoConnectionId>
  /** One entry per call to the lock's `run`. */
  readonly lockRuns: SilpoConnectionId[]
  /** `crashBeforeStore`: the next refresh "dies" after Silpo answered and before the tokens are stored. */
  readonly armed: Set<"crashBeforeStore">
}

export const makeStores = (): FakeStores => ({
  connections: new Map(),
  registrations: new Map(),
  refreshing: new Set(),
  lockRuns: [],
  armed: new Set()
})

const connectionStore = (stores: FakeStores) =>
  Layer.succeed(SilpoConnectionStore, {
    get: (id) => Effect.sync(() => Option.fromUndefinedOr(stores.connections.get(id))),
    forMember: (memberId) =>
      Effect.sync(() =>
        Option.fromUndefinedOr(
          [...stores.connections.values()].find(({ connection }) => connection.memberId === memberId)
        )
      ),
    sharedFor: (householdId) =>
      Effect.sync(() =>
        Option.fromUndefinedOr(
          [...stores.connections.values()].find(
            ({ connection }) => connection.householdId === householdId && connection.sharedWithHousehold
          )
        )
      ),
    create: (stored) =>
      Effect.gen(function* () {
        if (stored.connection.sharedWithHousehold && sharedByAnother(stores, stored.connection)) {
          yield* Effect.fail(new SilpoCartAlreadyShared())
        }
        for (const [id, existing] of stores.connections) {
          if (existing.connection.memberId === stored.connection.memberId) stores.connections.delete(id)
        }
        stores.connections.set(stored.connection.id, stored)
      }),
    saveTokens: (id, tokens) => update(stores, id, (stored) => ({ ...stored, tokens })),
    setShared: (id, shared) =>
      Effect.gen(function* () {
        const current = stores.connections.get(id)
        if (shared && current !== undefined && sharedByAnother(stores, current.connection)) {
          yield* Effect.fail(new SilpoCartAlreadyShared())
        }
        yield* update(stores, id, (stored) => ({
          ...stored,
          connection: { ...stored.connection, sharedWithHousehold: shared }
        }))
      }),
    setStatus: (id, status) =>
      update(stores, id, (stored) => ({ ...stored, connection: { ...stored.connection, status } })),
    remove: (id) =>
      Effect.sync(() => {
        stores.connections.delete(id)
      })
  })

/** Another Member's connection already shared with this one's Household, as the unique index refuses. */
const sharedByAnother = (stores: FakeStores, connection: StoredSilpoConnection["connection"]): boolean =>
  [...stores.connections.values()].some(
    (other) =>
      other.connection.householdId === connection.householdId &&
      other.connection.memberId !== connection.memberId &&
      other.connection.sharedWithHousehold
  )

const update = (
  stores: FakeStores,
  id: SilpoConnectionId,
  change: (stored: StoredSilpoConnection) => StoredSilpoConnection
) =>
  Effect.sync(() => {
    const stored = stores.connections.get(id)
    if (stored !== undefined) stores.connections.set(id, change(stored))
  })

const clientStore = (stores: FakeStores) =>
  Layer.succeed(SilpoClientStore, {
    get: (issuer) => Effect.sync(() => Option.fromUndefinedOr(stores.registrations.get(issuer))),
    saveIfAbsent: (registration) =>
      Effect.sync(() => {
        const existing = stores.registrations.get(registration.issuer)
        if (existing !== undefined) return existing
        stores.registrations.set(registration.issuer, registration)
        return registration
      })
  })

/** The lock as packages/db implements it: serialized, marked, stored before release. */
const refreshLock = (stores: FakeStores) =>
  Layer.effect(
    SilpoRefreshLock,
    Effect.map(Semaphore.make(1), (semaphore) =>
      SilpoRefreshLock.of({
        run: <E, R>(id: SilpoConnectionId, refresh: Effect.Effect<EncryptedSilpoTokens, E, R>) =>
          semaphore.withPermit(
            Effect.gen(function* () {
              stores.lockRuns.push(id)
              if (stores.refreshing.has(id)) yield* Effect.fail(new SilpoRefreshInterrupted())
              stores.refreshing.add(id)
              const tokens = yield* refresh.pipe(Effect.tapError(() => Effect.sync(() => stores.refreshing.delete(id))))
              if (stores.armed.delete("crashBeforeStore")) {
                yield* Effect.die("the process died before storing the tokens")
              }
              yield* update(stores, id, (stored) => ({ ...stored, tokens }))
              stores.refreshing.delete(id)
            })
          )
      })
    )
  )

/** Everything SilpoClient.layer needs, over the fake Silpo and in-memory ports. */
export const testLayer = (state: FakeSilpoState, stores: FakeStores, settings: Effect.Effect<SilpoSettingsShape>) =>
  Layer.mergeAll(
    fakeSilpoHttp(state),
    connectionStore(stores),
    clientStore(stores),
    refreshLock(stores),
    Layer.effect(SilpoSettings, settings)
  )
