/** The four destinations of the bottom navigation, in their order. */
export const tabs = ["chat", "recipes", "plan", "profile"] as const
export type Tab = (typeof tabs)[number]

/** Each tab's path. The tab is part of the URL, so Back and shared links land on it. */
export const tabPaths = {
  chat: "/chat",
  recipes: "/recipes",
  plan: "/plan",
  profile: "/profile"
} as const satisfies Readonly<Record<Tab, string>>

/** The tab a path belongs to, including paths below it; Chat for anything else. */
export const tabFromPath = (pathname: string): Tab =>
  tabs.find((tab) => pathname === tabPaths[tab] || pathname.startsWith(`${tabPaths[tab]}/`)) ?? "chat"

/** Whether a path fills the screen, hiding the tab bar: Guided Cooking Mode. */
export const isImmersive = (pathname: string): boolean => /^\/recipes\/[^/]+\/cook\/?$/u.test(pathname)
