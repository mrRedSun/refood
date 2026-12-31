import type { ThemeName } from "@refood/ui"
import type { KitchenStrings } from "./kitchen.ts"

/**
 * Every string the web app shows, accessible names and errors included. `en` and `uk` are both typed
 * as a `Dictionary`, so a key missing from either fails the typecheck; `test/dictionary.test.ts`
 * also checks that they hold the same keys and that no string is empty. Sentences are whole keys,
 * with placeholders as function parameters, because word order and endings differ.
 */
export interface Dictionary {
  readonly appName: string
  readonly tabs: {
    readonly chat: string
    readonly recipes: string
    readonly plan: string
    readonly profile: string
  }
  readonly tabBarLabel: string
  readonly close: string
  readonly tryAgain: string
  readonly loading: string
  /** A tab that failed to load or to render. */
  readonly routeError: {
    readonly title: string
    readonly hint: string
    readonly reload: string
  }
  readonly signIn: {
    readonly tagline: string
    readonly button: string
    readonly checking: string
    readonly failedTitle: string
    readonly failedHint: string
  }
  readonly chat: {
    readonly title: string
    readonly emptyTitle: string
    readonly emptyHint: string
  }
  readonly recipes: {
    readonly title: string
    readonly emptyTitle: string
    readonly emptyHint: string
  }
  readonly kitchen: KitchenStrings
  readonly plan: {
    readonly title: string
    readonly emptyTitle: string
    readonly emptyHint: string
  }
  readonly profile: {
    readonly title: string
    readonly householdLine: (name: string, members: number) => string
    readonly noHouseholdLine: string
    readonly appearance: string
    readonly theme: string
    readonly themes: Readonly<Record<ThemeName, string>>
    readonly language: string
    readonly household: string
    readonly householdFailed: string
    readonly householdEmptyTitle: string
    readonly householdEmptyHint: string
    readonly householdName: string
    readonly createHousehold: string
    readonly createFailed: string
    readonly alreadyInHousehold: string
    readonly you: string
    readonly invite: string
    readonly inviteTitle: (household: string) => string
    readonly inviteHint: (household: string, expires: Date) => string
    readonly inviteFailed: string
    readonly inviteLink: string
    readonly copyLink: string
    readonly linkCopied: string
    readonly copyFailed: string
    readonly targets: string
    readonly targetsEmpty: string
    readonly targetsHint: string
    readonly kitchenNotes: string
    readonly kitchenNotesEmpty: string
    readonly kitchenNotesHint: string
    readonly connections: string
    readonly silpo: string
    readonly silpoNotConnected: string
    readonly mcpClients: string
    readonly mcpClientsNone: string
    readonly telegram: string
    readonly telegramNotLinked: string
    readonly signOut: string
    readonly signOutFailed: string
  }
}
