import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Navigate,
  type RouterHistory
} from "@tanstack/react-router"
import { chatSearch } from "../features/chat/search.ts"
import { planSearch } from "../features/plan/search.ts"
import { parseCookSearch, parseLibrarySearch } from "../features/search.ts"
import { Gate } from "./Gate.tsx"
import { RouteError } from "./RouteError.tsx"
import { Shell } from "./Shell.tsx"
import { tabPaths } from "./tabs.ts"

const rootRoute = createRootRoute({
  component: () => (
    <Gate>
      <Shell />
    </Gate>
  ),
  // An unknown path inside the app lands on Chat rather than on a dead end.
  notFoundComponent: () => <Navigate to={tabPaths.chat} replace />
})

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: () => <Navigate to={tabPaths.chat} replace />
})

// Each tab is its own chunk, loaded the first time it opens.
const chatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: tabPaths.chat,
  validateSearch: chatSearch,
  component: lazyRouteComponent(() => import("../tabs/ChatTab.tsx"), "ChatTab")
})

const suggestionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: `${tabPaths.chat}/suggestions/$threadId/$cardId`,
  component: lazyRouteComponent(() => import("../tabs/RecipesTab.tsx"), "SuggestionTab")
})

const recipesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: tabPaths.recipes,
  validateSearch: parseLibrarySearch,
  component: lazyRouteComponent(() => import("../tabs/RecipesTab.tsx"), "RecipesTab")
})

const recipeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: `${tabPaths.recipes}/$recipeId`,
  component: lazyRouteComponent(() => import("../tabs/RecipesTab.tsx"), "RecipeTab")
})

const cookRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: `${tabPaths.recipes}/$recipeId/cook`,
  validateSearch: parseCookSearch,
  component: lazyRouteComponent(() => import("../tabs/RecipesTab.tsx"), "CookTab")
})

const planRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: tabPaths.plan,
  validateSearch: planSearch,
  component: lazyRouteComponent(() => import("../tabs/PlanTab.tsx"), "PlanTab")
})

const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: tabPaths.profile,
  component: lazyRouteComponent(() => import("../tabs/ProfileTab.tsx"), "ProfileTab")
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  chatRoute,
  suggestionRoute,
  recipesRoute,
  recipeRoute,
  cookRoute,
  planRoute,
  profileRoute
])

/** The app's router over `history`: the browser's in the app, memory in tests. */
export const createAppRouter = (history: RouterHistory) =>
  createRouter({ routeTree, history, defaultPreload: "intent", defaultErrorComponent: RouteError })

export type AppRouter = ReturnType<typeof createAppRouter>

declare module "@tanstack/react-router" {
  interface Register {
    router: AppRouter
  }
}
