/** The five destinations of the bottom navigation, in their order. */
export const tabs = ["chat", "recipes", "plan", "pantry", "profile"] as const
export type Tab = (typeof tabs)[number]

/** Each tab's path. The tab is part of the URL, so Back and shared links land on it. */
export const tabPaths = {
  chat: "/chat",
  recipes: "/recipes",
  plan: "/plan",
  pantry: "/pantry",
  profile: "/profile"
} as const satisfies Readonly<Record<Tab, string>>

/** What changed in refood, a page under Profile. */
export const whatsNewPath = "/profile/whats-new"

/** The Household's KitchenNotes, a page under Profile, so that a long list keeps Profile short. */
export const kitchenNotesPath = "/profile/kitchen-notes"

/** The tab a path belongs to, including paths below it; Chat for anything else. */
export const tabFromPath = (pathname: string): Tab =>
  tabs.find((tab) => pathname === tabPaths[tab] || pathname.startsWith(`${tabPaths[tab]}/`)) ?? "chat"

/** Whether a path fills the screen, hiding the tab bar: cooking a Recipe or a MealPrep, and putting its food away. */
export const isImmersive = (pathname: string): boolean =>
  /^\/(?:recipes\/[^/]+\/cook|plan\/meal-preps\/[^/]+\/(?:cook|store))\/?$/u.test(pathname)

/**
 * Whether a path is the page of a Recipe, saved or suggested, or of a MealPrep. On a phone it has its
 * own way back and its own dock, so the tab bar gives way.
 */
export const hasOwnDock = (pathname: string): boolean =>
  /^\/(?:recipes\/[^/]+|chat\/suggestions\/[^/]+\/[^/]+|plan\/meal-preps\/[^/]+)\/?$/u.test(pathname)
