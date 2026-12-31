import type { Dictionary } from "./dictionary.ts"
import { kitchenEn } from "./kitchen.en.ts"
import { countOf, formatDate } from "./plural.ts"

export const en: Dictionary = {
  appName: "refood",
  tabs: { chat: "Chat", recipes: "Recipes", plan: "Plan", profile: "Profile" },
  tabBarLabel: "Main sections",
  close: "Close",
  tryAgain: "Try again",
  loading: "Loading",
  routeError: {
    title: "This page didn't open",
    hint: "Check your connection and reload the app.",
    reload: "Reload"
  },
  signIn: {
    tagline: "Plan the week, keep your recipes and fill your Silpo cart, together with your Household.",
    button: "Sign in",
    checking: "Checking whether you're signed in",
    failedTitle: "Couldn't reach refood",
    failedHint: "Check your connection and try again."
  },
  chat: {
    title: "Chef",
    emptyTitle: "What are we cooking today?",
    emptyHint: "Soon you'll be able to ask the chef here to plan your meals or change a recipe."
  },
  recipes: {
    title: "Recipes",
    emptyTitle: "No recipes yet",
    emptyHint: "Recipes you add or import will show up here."
  },
  kitchen: kitchenEn,
  plan: {
    title: "This week",
    emptyTitle: "Nothing planned yet",
    emptyHint: "Your Household's meals for the week will show up here."
  },
  profile: {
    title: "Profile",
    householdLine: (name, members) => `${name} · ${countOf("en", members, { one: "member", other: "members" })}`,
    noHouseholdLine: "Not in a Household yet",
    appearance: "Appearance",
    theme: "Theme",
    themes: { light: "Light", dark: "Dark", pink: "Pretty Pink" },
    language: "Language",
    household: "Household",
    householdFailed: "Couldn't load your Household.",
    householdEmptyTitle: "Start a Household",
    householdEmptyHint:
      "A Household plans, shops and cooks together. Create yours, or open an invite link someone sent you.",
    householdName: "Household name",
    createHousehold: "Create",
    createFailed: "Couldn't create the Household. Try again.",
    alreadyInHousehold: "You already belong to a Household.",
    you: "You",
    invite: "Invite a member",
    inviteTitle: (household) => `Invite to ${household}`,
    inviteHint: (household, expires) =>
      `Anyone with this link can join ${household} once, until ${formatDate("en", expires)}.`,
    inviteFailed: "Couldn't create an invite link. Try again.",
    inviteLink: "Invite link",
    copyLink: "Copy link",
    linkCopied: "Link copied",
    copyFailed: "Couldn't copy. Select the link and copy it yourself.",
    targets: "Targets",
    targetsEmpty: "No targets yet",
    targetsHint: "Daily energy, protein, or a weekly budget for your Household.",
    kitchenNotes: "Kitchen notes",
    kitchenNotesEmpty: "No kitchen notes yet",
    kitchenNotesHint: "Tell the chef something lasting about your kitchen in Chat, and it will show up here.",
    connections: "Connections",
    silpo: "Silpo",
    silpoNotConnected: "Not connected",
    mcpClients: "MCP clients",
    mcpClientsNone: "None connected",
    telegram: "Telegram",
    telegramNotLinked: "Not linked",
    signOut: "Sign out",
    signOutFailed: "Couldn't sign out. Try again."
  }
}
