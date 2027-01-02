import { render } from "@testing-library/react"
import { createMemoryHistory } from "@tanstack/react-router"
import { ChefModelForbidden, FollowEvent } from "@refood/domain"
import { Effect, Layer, ManagedRuntime, Option, Stream } from "effect"
import { TryAgainAfter } from "../src/api/lasting.ts"
import { ApiUnavailable, WebApi, type WebApiShape } from "../src/api/WebApi.ts"
import type { AppServices, Run } from "../src/api/Run.tsx"
import { App } from "../src/app/App.tsx"
import { createAppRouter, type AppRouter } from "../src/app/router.tsx"
import type { InstallStore } from "../src/features/install/store.ts"
import type { PushDevice } from "../src/features/notifications/device.ts"
import type { RunningBuild } from "../src/features/whatsNew/BuildContext.tsx"
import type { PreferenceStore } from "../src/preferences/Preferences.tsx"
import { connectedStatus, household, marta } from "./fixtures.ts"
import { fakeKitchen } from "./kitchen.ts"
import { thread, weekView } from "./planFixtures.ts"

const notFaked = () => Effect.fail(new ApiUnavailable({ cause: "not faked" }))

/** A fake api: Marta, signed in, in a Household of two, unless a test says otherwise. */
export const fakeApi = (overrides: Partial<WebApiShape> = {}): Layer.Layer<WebApi> =>
  Layer.succeed(
    WebApi,
    WebApi.of({
      me: Effect.succeed(marta),
      signOut: Effect.void,
      currentHousehold: Effect.succeed(Option.some(household)),
      createHousehold: () => Effect.fail(new ApiUnavailable({ cause: "not faked" })),
      createInvite: Effect.fail(new ApiUnavailable({ cause: "not faked" })),
      removeMember: notFaked,
      // Refused, as for any Household but the server's first; chefModel.test.tsx lets Marta in.
      chefModel: Effect.fail(new ChefModelForbidden()),
      chooseChefModel: notFaked,
      resetChefModel: notFaked(),
      threads: Effect.succeed([]),
      createThread: Effect.succeed(thread),
      messages: () => Effect.succeed([]),
      shareThread: notFaked,
      removeThread: notFaked,
      uploadPhoto: notFaked,
      turn: () => Stream.fail(new ApiUnavailable({ cause: "not faked" })),
      follow: () => Stream.make(FollowEvent.cases.Idle.make({})),
      stopTurn: () => Effect.void,
      apply: () => Stream.fail(new ApiUnavailable({ cause: "not faked" })),
      saveSuggestion: notFaked,
      week: (weekStart) => Effect.succeed(weekView(weekStart)),
      putSlots: notFaked,
      removeSlot: notFaked,
      markSlot: notFaked,
      copyWeek: notFaked,
      currentList: Effect.succeed(Option.none()),
      kitchenNotes: Effect.succeed([]),
      addKitchenNote: notFaked,
      editKitchenNote: notFaked,
      removeKitchenNote: notFaked,
      mealPreps: () => Effect.succeed([]),
      mealPrep: notFaked,
      addPrepEvent: notFaked,
      finishDishes: notFaked,
      moveMealPrep: notFaked,
      resumeMealPrep: notFaked,
      startMealPrepOver: notFaked,
      pantry: Effect.succeed([]),
      changePantry: notFaked,
      applyPantryPhoto: notFaked,
      applyWeekDraft: notFaked,
      tellPantry: notFaked,
      pictures: Effect.succeed([]),
      uploadPicture: notFaked,
      removePicture: notFaked(),
      generateList: notFaked,
      addItem: notFaked,
      patchItem: notFaked,
      addBought: notFaked,
      removeItem: notFaked,
      matchList: notFaked,
      syncCart: notFaked,
      undo: notFaked,
      mcpClients: Effect.succeed([]),
      revokeMcpClient: notFaked,
      personalTokens: Effect.succeed([]),
      createPersonalToken: notFaked,
      revokePersonalToken: notFaked,
      telegramAccounts: Effect.succeed([]),
      unlinkTelegram: notFaked,
      // Off, so no test of another screen meets a dialog; whatsNew.test.tsx turns it on.
      whatsNew: Effect.succeed({ since: { _tag: "NewMember" }, tell: false }),
      foodEstimates: Effect.succeed([]),
      foodCorrections: Effect.succeed([]),
      correctFood: notFaked,
      resetFood: notFaked,
      changeWhatsNew: () => Effect.void,
      appPage: notFaked(),
      // Off, as on a server without a key; notifications.test.tsx turns it on.
      pushAvailability: Effect.succeed({ _tag: "Off" }),
      subscribePush: notFaked,
      unsubscribePush: notFaked(),
      answerSeen: notFaked,
      reportTimers: notFaked,
      timerRang: notFaked,
      silpoStatus: Effect.succeed(connectedStatus),
      silpoConnect: notFaked,
      silpoShare: notFaked,
      silpoDisconnect: Effect.fail(new ApiUnavailable({ cause: "not faked" })),
      ...overrides
    })
  )

export const runOver = (
  layer: Layer.Layer<WebApi>,
  kitchen: Layer.Layer<Exclude<AppServices, WebApi>> = fakeKitchen(),
  // None, so a cut is an error at once; a test of coming back gives its own.
  tryAgainAfter: readonly number[] = []
): Run => {
  const runtime = ManagedRuntime.make(Layer.mergeAll(layer, kitchen, Layer.succeed(TryAgainAfter, tryAgainAfter)))
  return (effect, options) => runtime.runPromiseExit(effect, options)
}

/** Preferences in memory, with what was last written. */
export const memoryStore = (initial: string | null = null) => {
  const state = { value: initial }
  const store: PreferenceStore = {
    read: () => state.value,
    write: (value) => {
      state.value = value
    }
  }
  return { store, state }
}

/** The whole app at `path`, over the fake api, as main.tsx assembles it. */
export const renderApp = (
  path: string,
  options: {
    readonly api?: Layer.Layer<WebApi>
    readonly kitchen?: Layer.Layer<Exclude<AppServices, WebApi>>
    readonly tryAgainAfter?: readonly number[]
    readonly store?: PreferenceStore
    readonly install?: InstallStore
    readonly build?: RunningBuild
    readonly push?: PushDevice
  } = {}
): { readonly router: AppRouter } => {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  render(
    <App
      run={runOver(options.api ?? fakeApi(), options.kitchen, options.tryAgainAfter)}
      router={router}
      store={options.store ?? memoryStore().store}
      {...(options.install === undefined ? {} : { install: options.install })}
      {...(options.build === undefined ? {} : { build: options.build })}
      {...(options.push === undefined ? {} : { push: options.push })}
    />
  )
  return { router }
}
